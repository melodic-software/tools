import { decoded, masked, withoutKeys, withoutTyped } from "./mask.ts";

const secret =
  /token|secret|passw|pwd|auth|session|signature|credential|jwt|saml|assertion|(?:^|[_-])(?:key|sig|code|otp|sid)$|(?:api|access)key/i;
const veil = "hidden";
export const anyUrl = /[a-z][a-z\d+.-]*:\/\/[^\s"]+/gi;

export function pageAt(url: string): string {
  if (!URL.canParse(url)) {
    return url;
  }
  const parsed = new URL(url);
  if (!/^#[/!]/.test(parsed.hash)) {
    parsed.hash = "";
  }
  return parsed.href;
}

function withoutSecretIn(name: string, value: string): string {
  if (secret.test(name)) {
    return veil;
  }
  const plain = decoded(value);
  const safe = withoutKeys(withoutSecretFields(plain), veil);
  return safe === plain ? value : encodeURIComponent(safe);
}
function withoutSecretFields(text: string): string {
  return text.replaceAll(
    /([^?&#=]+)(?:=([^&#]*))?/g,
    (part, name: string, value: string | undefined) =>
      value === undefined
        ? inEachPart(part, withoutKeysOf)
        : `${name}=${withoutSecretIn(name, value)}`,
  );
}
const withoutKeysOf = (text: string): string => withoutKeys(text, veil);
const inEachPart = (path: string, hide: (read: string) => string): string =>
  path
    .split("/")
    .map((part) => {
      const read = decoded(part);
      const shown = hide(read);
      return shown === read ? part : encodeURI(shown);
    })
    .join("/");
const asInPath = (words: string): string[] => [words, words.replaceAll("\\", "/")];
const withoutSecretParts = (path: string, typed: readonly string[]): string =>
  inEachPart(withoutTyped(path, typed.flatMap(asInPath), veil), (read) => masked(read, veil));

export function withoutQuery(url: string): string {
  if (!URL.canParse(url)) {
    return "";
  }
  const parsed = new URL(url);
  if (parsed.protocol === "data:") {
    return parsed.protocol;
  }
  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = /^#[/!]/.test(parsed.hash) ? parsed.hash.replace(/\?.*/, "") : "";
  return parsed.href;
}

export function recordedUrl(url: string, typed: readonly string[] = []): string {
  const bare = withoutQuery(url);
  if (!URL.canParse(bare)) {
    return bare;
  }
  const parsed = new URL(bare);
  parsed.pathname = withoutSecretParts(parsed.pathname, typed);
  parsed.hash = withoutSecretParts(parsed.hash, typed);
  return parsed.href;
}

const withoutValuesIn = (text: string): string =>
  text.replaceAll(/[^?&#]+/g, (part) => part.replace(/^([^=]*=)?.*$/s, `$1${veil}`));

export function withoutValues(url: string): string {
  const parsed = new URL(url);
  parsed.search = withoutValuesIn(parsed.search);
  parsed.hash = withoutValuesIn(parsed.hash);
  return parsed.href;
}

export const hasHiddenParts = (url: string): boolean =>
  decoded(url)
    .split(/[/?&#]/)
    .some((part) => part === veil || part.endsWith(`=${veil}`));

export function withoutSecrets(url: string): string {
  if (!URL.canParse(url)) {
    return url;
  }
  const parsed = new URL(url);
  parsed.username = "";
  parsed.password = "";
  parsed.pathname = inEachPart(parsed.pathname, withoutKeysOf);
  parsed.search = withoutSecretFields(parsed.search);
  parsed.hash = withoutSecretFields(parsed.hash);
  return parsed.href;
}

export const withoutSecretsIn = (text: string): string =>
  text.replaceAll(anyUrl, (url) => withoutSecrets(url));
