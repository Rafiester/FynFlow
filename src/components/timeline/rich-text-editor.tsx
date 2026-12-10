"use client";

import React, { useCallback, useState, useSyncExternalStore } from "react";
import { useEditor, EditorContent, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Underline from "@tiptap/extension-underline";
import TextAlign from "@tiptap/extension-text-align";
import { TextStyle } from "@tiptap/extension-text-style";
import Color from "@tiptap/extension-color";
import Highlight from "@tiptap/extension-highlight";
import Link from "@tiptap/extension-link";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Eraser,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link2,
  List,
  ListOrdered,
  Palette,
  Redo2,
  Strikethrough,
  Underline as UnderlineIcon,
  Undo2,
  Unlink,
} from "lucide-react";
import { cn } from "@/lib/utils/cn";
import type { RichTextJson } from "@/types/domain";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/controls";

const TEXT_COLORS = [
  { label: "Default", value: "" },
  { label: "Zinc", value: "#18181B" },
  { label: "Blue", value: "#2563EB" },
  { label: "Green", value: "#16A34A" },
  { label: "Amber", value: "#D97706" },
  { label: "Red", value: "#DC2626" },
];

const HIGHLIGHT_COLORS = [
  { label: "None", value: "" },
  { label: "Yellow", value: "#FEF08A" },
  { label: "Green", value: "#BBF7D0" },
  { label: "Blue", value: "#BFDBFE" },
  { label: "Amber", value: "#FDE68A" },
];

export const EMPTY_RICH_TEXT_DOC: RichTextJson = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

export function usePmRichTextEditor({
  initialContent,
  editable,
  ariaLabel,
  editorClassName = "min-h-[200px] max-h-[340px]",
  onUpdate,
}: {
  initialContent: RichTextJson;
  editable: boolean;
  ariaLabel: string;
  editorClassName?: string;
  onUpdate: () => void;
}) {
  return useEditor({
    immediatelyRender: false,
    editable,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Underline,
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({
        types: ["heading", "paragraph"],
      }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          rel: "noopener noreferrer nofollow",
          target: "_blank",
        },
      }),
    ],
    content: initialContent,
    editorProps: {
      attributes: {
        class: cn(
          "tiptap-editor overflow-y-auto px-4 py-3 text-[16px] leading-[1.65] text-foreground focus:outline-none",
          editorClassName
        ),
        "aria-label": ariaLabel,
        "data-lenis-prevent": "true",
      },
    },
    onUpdate: () => {
      onUpdate();
    },
  });
}

function ToolbarButton({
  active = false,
  disabled = false,
  label,
  onClick,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={label}
          aria-pressed={active}
          onClick={onClick}
          className={cn(
            "inline-flex h-7 w-7 items-center justify-center rounded-[6px] text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40 cursor-pointer",
            active
              ? "bg-primary-subtle text-primary-text ring-1 ring-primary/30 dark:bg-primary/20 dark:text-red-300"
              : "text-muted-foreground hover:bg-muted hover:text-foreground"
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}

export function RichTextEditorField({
  editor,
  readOnly = false,
  placeholder = "Write an activity update, milestone status, or notes...",
}: {
  editor: Editor | null;
  readOnly?: boolean;
  placeholder?: string;
}) {
  const [linkPromptOpen, setLinkPromptOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [showColorMenu, setShowColorMenu] = useState(false);
  const [showHighlightMenu, setShowHighlightMenu] = useState(false);

  const applyLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor || readOnly) return;
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      const normalized =
        trimmed.startsWith("http://") || trimmed.startsWith("https://")
          ? trimmed
          : `https://${trimmed}`;
      editor
        .chain()
        .focus()
        .extendMarkRange("link")
        .setLink({ href: normalized })
        .run();
    }
    setLinkUrl("");
    setLinkPromptOpen(false);
  };

  const subscribeEmpty = useCallback(
    (onStoreChange: () => void) => {
      if (!editor) return () => {};
      editor.on("update", onStoreChange);
      editor.on("transaction", onStoreChange);
      return () => {
        editor.off("update", onStoreChange);
        editor.off("transaction", onStoreChange);
      };
    },
    [editor]
  );

  const isEmpty = useSyncExternalStore(
    subscribeEmpty,
    () => !editor || editor.isEmpty,
    () => true
  );

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-surface transition-colors focus-within:border-border-strong focus-within:ring-2 focus-within:ring-ring/20">
      <div
        role="toolbar"
        aria-label="Rich text formatting"
        className="flex flex-wrap items-center gap-1 border-b border-border bg-muted/25 px-2.5 py-1.5"
      >
        <div role="group" aria-label="Text emphasis" className="flex items-center gap-0.5">
          <ToolbarButton
            label="Bold (Ctrl/Cmd+B)"
            disabled={readOnly}
            active={editor?.isActive("bold")}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          >
            <Bold className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Italic (Ctrl/Cmd+I)"
            disabled={readOnly}
            active={editor?.isActive("italic")}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
          >
            <Italic className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Underline (Ctrl/Cmd+U)"
            disabled={readOnly}
            active={editor?.isActive("underline")}
            onClick={() => editor?.chain().focus().toggleUnderline().run()}
          >
            <UnderlineIcon className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Strikethrough"
            disabled={readOnly}
            active={editor?.isActive("strike")}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
          >
            <Strikethrough className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
        </div>

        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

        <div role="group" aria-label="Headings and lists" className="flex items-center gap-0.5">
          <ToolbarButton
            label="Heading 2"
            disabled={readOnly}
            active={editor?.isActive("heading", { level: 2 })}
            onClick={() =>
              editor?.chain().focus().toggleHeading({ level: 2 }).run()
            }
          >
            <Heading2 className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Heading 3"
            disabled={readOnly}
            active={editor?.isActive("heading", { level: 3 })}
            onClick={() =>
              editor?.chain().focus().toggleHeading({ level: 3 }).run()
            }
          >
            <Heading3 className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Bullet List"
            disabled={readOnly}
            active={editor?.isActive("bulletList")}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          >
            <List className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Numbered List"
            disabled={readOnly}
            active={editor?.isActive("orderedList")}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          >
            <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
        </div>

        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

        <div role="group" aria-label="Text alignment" className="flex items-center gap-0.5">
          <ToolbarButton
            label="Align Left"
            disabled={readOnly}
            active={editor?.isActive({ textAlign: "left" })}
            onClick={() => editor?.chain().focus().setTextAlign("left").run()}
          >
            <AlignLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Align Center"
            disabled={readOnly}
            active={editor?.isActive({ textAlign: "center" })}
            onClick={() => editor?.chain().focus().setTextAlign("center").run()}
          >
            <AlignCenter className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Align Right"
            disabled={readOnly}
            active={editor?.isActive({ textAlign: "right" })}
            onClick={() => editor?.chain().focus().setTextAlign("right").run()}
          >
            <AlignRight className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
        </div>

        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

        <div role="group" aria-label="Colors and links" className="flex items-center gap-0.5">
          <div className="relative">
            <ToolbarButton
              label="Text Color"
              disabled={readOnly}
              active={showColorMenu}
              onClick={() => {
                setShowColorMenu((v) => !v);
                setShowHighlightMenu(false);
              }}
            >
              <Palette className="h-3.5 w-3.5" aria-hidden="true" />
            </ToolbarButton>
            {showColorMenu ? (
              <div className="absolute left-0 top-8 z-30 flex items-center gap-1 rounded-md border border-border bg-popover p-1.5 shadow-md">
                {TEXT_COLORS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    title={c.label}
                    aria-label={`Set text color ${c.label}`}
                    onClick={() => {
                      if (!c.value) {
                        editor?.chain().focus().unsetColor().run();
                      } else {
                        editor?.chain().focus().setColor(c.value).run();
                      }
                      setShowColorMenu(false);
                    }}
                    className="h-5 w-5 rounded border border-border cursor-pointer"
                    style={{
                      backgroundColor: c.value || "var(--surface)",
                    }}
                  />
                ))}
              </div>
            ) : null}
          </div>

          <div className="relative">
            <ToolbarButton
              label="Highlight Text"
              disabled={readOnly}
              active={editor?.isActive("highlight") || showHighlightMenu}
              onClick={() => {
                setShowHighlightMenu((v) => !v);
                setShowColorMenu(false);
              }}
            >
              <Highlighter className="h-3.5 w-3.5" aria-hidden="true" />
            </ToolbarButton>
            {showHighlightMenu ? (
              <div className="absolute left-0 top-8 z-30 flex items-center gap-1 rounded-md border border-border bg-popover p-1.5 shadow-md">
                {HIGHLIGHT_COLORS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    title={c.label}
                    aria-label={`Set highlight ${c.label}`}
                    onClick={() => {
                      if (!c.value) {
                        editor?.chain().focus().unsetHighlight().run();
                      } else {
                        editor
                          ?.chain()
                          .focus()
                          .toggleHighlight({ color: c.value })
                          .run();
                      }
                      setShowHighlightMenu(false);
                    }}
                    className="h-5 w-5 rounded border border-border cursor-pointer"
                    style={{
                      backgroundColor: c.value || "var(--surface)",
                    }}
                  />
                ))}
              </div>
            ) : null}
          </div>

          <ToolbarButton
            label="Insert or Edit Link"
            disabled={readOnly}
            active={editor?.isActive("link") || linkPromptOpen}
            onClick={() => {
              const prev = editor?.getAttributes("link").href as
                | string
                | undefined;
              setLinkUrl(prev ?? "");
              setLinkPromptOpen((v) => !v);
              setShowColorMenu(false);
              setShowHighlightMenu(false);
            }}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>

          {editor?.isActive("link") && !readOnly ? (
            <ToolbarButton
              label="Remove Link"
              onClick={() =>
                editor
                  ?.chain()
                  .focus()
                  .extendMarkRange("link")
                  .unsetLink()
                  .run()
              }
            >
              <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
            </ToolbarButton>
          ) : null}
        </div>

        <span className="mx-0.5 h-4 w-px bg-border" aria-hidden="true" />

        <div role="group" aria-label="Reset and history" className="flex items-center gap-0.5">
          <ToolbarButton
            label="Clear Formatting"
            disabled={readOnly}
            onClick={() =>
              editor?.chain().focus().unsetAllMarks().clearNodes().run()
            }
          >
            <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Undo (Ctrl/Cmd+Z)"
            disabled={readOnly || !editor?.can().undo()}
            onClick={() => editor?.chain().focus().undo().run()}
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Redo (Ctrl/Cmd+Shift+Z)"
            disabled={readOnly || !editor?.can().redo()}
            onClick={() => editor?.chain().focus().redo().run()}
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
        </div>
      </div>

      {linkPromptOpen && !readOnly ? (
        <form
          onSubmit={applyLink}
          className="flex items-center gap-2 border-b border-border bg-muted/30 px-3 py-2"
        >
          <Input
            type="url"
            aria-label="Hyperlink URL"
            placeholder="https://…"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            className="h-8 flex-1"
          />
          <Button type="submit" size="xs">
            Apply
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => setLinkPromptOpen(false)}
          >
            Cancel
          </Button>
        </form>
      ) : null}

      <div
        className="relative"
        onPointerDown={() => {
          setShowColorMenu(false);
          setShowHighlightMenu(false);
        }}
      >
        {isEmpty && !readOnly && placeholder ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-4 right-4 top-3 select-none text-[16px] leading-[1.65] text-muted-foreground/70"
          >
            {placeholder}
          </div>
        ) : null}
        <EditorContent editor={editor} />
      </div>
    </div>
  );
}
