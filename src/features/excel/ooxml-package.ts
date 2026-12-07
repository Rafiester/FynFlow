// Server-only reader. Read package parts in memory with limits on actual inflated bytes.
import JSZip from "jszip";
import { SaxesParser } from "saxes";
import path from "node:path/posix";

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  text: string;
  children: XmlNode[];
}
export function elements(node: XmlNode | undefined, name: string): XmlNode[] {
  return node?.children.filter((c) => c.name === name) ?? [];
}
export function child(node: XmlNode | undefined, name: string) {
  return elements(node, name)[0];
}
export function runs(node?: XmlNode): string {
  return (
    node?.children
      .map((n) => (n.name === "t" ? n.text : n.name === "r" ? runs(n) : ""))
      .join("") ?? ""
  );
}

export async function readPackage(buffer: Buffer) {
  if (
    buffer.length < 22 ||
    buffer.length > MAX_FILE_BYTES ||
    buffer.readUInt32LE(0) !== 0x04034b50
  )
    throw Error("Choose an XLSX workbook under 8 MiB.");
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (
    end < 0 ||
    end + 22 > buffer.length ||
    buffer.readUInt16LE(end + 4) !== 0 ||
    buffer.readUInt16LE(end + 6) !== 0 ||
    buffer.readUInt16LE(end + 10) > 512 ||
    buffer.readUInt32LE(end + 12) > 512 * 1024 ||
    buffer.readUInt32LE(end + 16) >= end
  )
    throw Error("Invalid or oversized ZIP directory.");
  const zip = await JSZip.loadAsync(buffer);
  const files = Object.values(zip.files);
  if (files.length > 512)
    throw Error("Workbook contains too many package parts.");
  let declared = 0;
  for (const f of files) {
    const size =
      (f as unknown as { _data?: { uncompressedSize: number } })._data
        ?.uncompressedSize ?? 0;
    declared += size;
    if (
      size > 20_000_000 ||
      declared > 50_000_000 ||
      (f.unsafeOriginalName && f.unsafeOriginalName !== f.name) ||
      /(^\/|\\|vbaProject\.bin$)/i.test(f.name)
    )
      throw Error("Unsafe or oversized workbook package.");
  }
  let bytes = 0,
    nodes = 0;
  const cache = new Map<string, XmlNode>();
  async function xml(name?: string) {
    if (!name) return undefined;
    const found = cache.get(name);
    if (found) return found;
    const file = zip.file(name);
    if (!file) throw Error("Workbook relationship points to a missing part.");
    const document: XmlNode = { name: "", attrs: {}, children: [], text: "" };
    const stack = [document];
    const parser = new SaxesParser({ xmlns: false });
    parser.on("doctype", () => {
      throw Error("Document type declarations are unsupported.");
    });
    parser.on("opentag", (tag) => {
      if (++nodes > 500000 || stack.length > 64)
        throw Error("Workbook XML exceeds parser limits.");
      const node = {
        name: tag.name.split(":").pop()!,
        attrs: tag.attributes,
        children: [],
        text: "",
      };
      stack.at(-1)!.children.push(node);
      stack.push(node);
    });
    parser.on("closetag", () => {
      stack.pop();
    });
    const append = (s: string) => {
      stack.at(-1)!.text += s;
    };
    parser.on("text", append);
    parser.on("cdata", append);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const stream = file.nodeStream();
    let partBytes = 0;
    await new Promise<void>((resolve, reject) => {
      stream
        .on("error", reject)
        .on("end", resolve)
        .on("data", (chunk: Buffer) => {
          try {
            bytes += chunk.length;
            partBytes += chunk.length;
            if (bytes > 50_000_000 || partBytes > 20_000_000)
              throw Error("Inflated workbook exceeds size limits.");
            parser.write(decoder.decode(chunk, { stream: true }));
          } catch (error) {
            stream.pause();
            reject(error);
          }
        });
    });
    parser.write(decoder.decode()).close();
    const root = document.children[0];
    if (!root) throw Error("Empty XML part.");
    cache.set(name, root);
    return root;
  }
  async function relationships(owner: string) {
    const rel = path.join(
      path.dirname(owner),
      "_rels",
      path.basename(owner) + ".rels",
    );
    const root = zip.file(rel) ? await xml(rel) : undefined;
    return elements(root, "Relationship")
      .filter((n) => n.attrs.TargetMode !== "External")
      .map((n) => {
        const target = n.attrs.Target!;
        const part = path.normalize(
          target.startsWith("/")
            ? target.slice(1)
            : path.join(path.dirname(owner), target),
        );
        if (part.startsWith("../") || /[:\\]/.test(part))
          throw Error("Invalid package relationship.");
        return {
          id: n.attrs.Id,
          type: n.attrs.Type?.split("/").pop()?.toLowerCase(),
          part,
        };
      });
  }
  return { xml, relationships };
}
