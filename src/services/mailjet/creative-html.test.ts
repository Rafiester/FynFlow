import { expect, it, vi } from "vitest";
import { renderMailjetCreative } from "./creative-html";
import { staticMailjetImage } from "./creative-images";

it("renders Mailjet static assets without loading remote trackers or keeping active controls", async () => {
  const asset =
    "https://preview.mjt.lu/img2/abcde/4dc70f05-2bc9-4398-aabb-9acb4fe65e0d/image";
  const image = vi.fn(async () => "data:image/png;base64,AAAA");
  const output = await renderMailjetCreative(
    `<style>@import 'https://tracker.invalid/font'; @media(max-width:500px){td{color:red}}</style>
    <meta http-equiv="refresh" content="0;url=https://tracker.invalid">
    <script>alert(1)</script><iframe src="https://tracker.invalid"></iframe>
    <form action="https://tracker.invalid"><input></form>
    <table width="600"><tr><td style="background-color: red;"><img src="${asset}" onerror="alert(1)">
    <img src="https://preview.mjt.lu/op/recipient"><img src="${asset}" width="1">
    <img src="${asset}?recipient=secret"><a href="https://tracker.invalid" target="_blank">Shop now</a>
    </td></tr></table>`,
    null,
    image,
  );

  expect(image).toHaveBeenCalledTimes(1);
  expect(output).toMatchObject({
    desktopWidth: 600,
    renderedImages: 1,
    omittedImages: 3,
  });
  expect(output.html).toContain("img-src data:");
  expect(output.html).toContain("data:image/png;base64,AAAA");
  expect(output.html).toContain("Shop now");
  expect(output.html).toContain("@media(max-width:500px)");
  expect(output.html).toContain("background-color: red");
  expect(output.html).not.toMatch(
    /tracker\.invalid|<script|<iframe|<form|onerror=|href=|target=|recipient=secret/,
  );
});

it("rejects unsafe asset origins and renders the original text as escaped markup", async () => {
  expect(
    staticMailjetImage("http://preview.mjt.lu/tplimg/a/b/c/image.png"),
  ).toBeNull();
  expect(
    staticMailjetImage(
      "https://preview.mjt.lu.attacker.invalid/tplimg/a/b/c/image.png",
    ),
  ).toBeNull();
  expect(
    staticMailjetImage("https://127.0.0.1/tplimg/a/b/c/image.png"),
  ).toBeNull();
  const result = await renderMailjetCreative(null, "<Hello>\nOriginal text");
  expect(result.html).toContain("&lt;Hello&gt;\nOriginal text");
});
