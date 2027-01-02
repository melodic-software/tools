export type Preview = "picture" | "text" | "video" | "none";

const textTypes = /^text\/|[/+](?:json|xml|yaml|javascript)$/;
const textEndings = /\.(?:md|txt|csv|tsv|log|json|jsonl|xml|yaml|yml|toml|ts|js|css|html)$/i;

export function previewOf({ name, type }: Pick<File, "name" | "type">): Preview {
  if (type.startsWith("image/")) {
    return "picture";
  }
  if (type === "video/mp2t" && /\.ts$/i.test(name)) {
    return "text";
  }
  if (/^(?:video|audio)\/[\w.-]+(?:;|$)/.test(type)) {
    return "video";
  }
  return textTypes.test(type) || textEndings.test(name) ? "text" : "none";
}
