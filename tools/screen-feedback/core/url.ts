import { decoded, masked, withoutKeys, withoutTyped } from "./mask.ts";

const secret =
  /token|secret|passw|pwd|auth|session|signature|credential|jwt|saml|assertion|(?:^|[_-])(?:key|sig|code|otp|sid|pass)$|pass(?:phrase|code)|(?:api|access)key/i;
const secretAsLastWord = /[a-z\d](?:Key|Sig|Code|Otp|Sid|Pass)$/;
const veil = "hidden";
const mostLayers = 5;
export const anyUrl = /[a-z][a-z\d+.-]{0,30}:\/\/[^\s"]+/gi;
export const isSecretName = (name: string): boolean =>
  secret.test(name) || secretAsLastWord.test(name);

export function haveSameOrigin(one: string, other: string): boolean {
  if (!(URL.canParse(one) && URL.canParse(other))) {
    return false;
  }
  const [a, b] = [new URL(one), new URL(other)];
  if (a.protocol === "file:") {
    return withoutQuery(one) === withoutQuery(other);
  }
  return a.origin !== "null" && a.origin === b.origin;
}

export const isOnSameSite = (address: string): boolean => /^(?:\/(?![/\\])|[?#])\S*$/.test(address);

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

const startInWsl = /^file:\/\/wsl(?:\.localhost|\$)\/[^/]+(?=\/)/i;
const startOfDrive = /^file:\/\/\/([a-z]):(?=\/)/i;
/** One form for a file that Linux and Windows call differently, to compare pages and never to open one. */
export const sameForEachSystem = (url: string): string =>
  pageAt(url)
    .replace(startInWsl, "file://")
    .replace(startOfDrive, (_, drive: string) => `file:///mnt/${drive.toLowerCase()}`);

const lastNameIn = (text: string): string => text.slice(text.lastIndexOf(";") + 1);
const decodedRun = (run: string): string => {
  const whole = decoded(run);
  return whole === run ? run.replaceAll(/%[0-7][\da-f]/gi, decoded) : whole;
};
const decodedParts = (text: string): string => text.replaceAll(/(?:%[\da-f]{2})+/gi, decodedRun);
const withoutLogin = (text: string): string => text.replaceAll(/(\/\/|:\/)[^/?#\s]+@/g, "$1");
const isSecretField = (name: string): boolean => isSecretName(lastNameIn(decodedParts(name)));
const withoutSecretsAsWritten = (text: string, layers = mostLayers): string =>
  withoutLogin(text).replaceAll(
    /([^?&#=]+)(?:=([^&#]*))?/g,
    (part, name: string, value: string | undefined) => {
      if (value === undefined) {
        return part;
      }
      const isHidden = isSecretField(name) || layers === 0;
      return `${name}=${isHidden ? veil : withoutSecretsAsWritten(value, layers - 1)}`;
    },
  );
function withoutSecretIn(value: string, layers: number): string {
  if (layers === 0) {
    return veil;
  }
  const written = withoutSecretsAsWritten(value, layers - 1);
  const plain = decodedParts(written);
  if (plain === written) {
    return withoutKeys(withoutSecretFields(written, layers - 1), veil);
  }
  const safe = withoutSecretIn(plain, layers - 1);
  return safe === plain ? written : encodeURIComponent(safe);
}
function withoutSecretFields(text: string, layers = mostLayers): string {
  return text.replaceAll(
    /([^?&#=]+)(?:=([^&#]*))?/g,
    (part, name: string, value: string | undefined) =>
      value === undefined
        ? withoutSecretsInBare(part, layers)
        : `${name}=${isSecretField(name) ? veil : withoutSecretIn(value, layers)}`,
  );
}
const withoutKeysOf = (text: string): string => withoutKeys(text, veil);
function withoutSecretsInBare(text: string, layers: number): string {
  return inEachPart(text, (read, isDecoded) => {
    if (!isDecoded) {
      return withoutKeysOf(read);
    }
    return layers === 0 ? veil : withoutSecretFields(withoutLogin(read), layers - 1);
  });
}
const inEachPart = (path: string, hide: (read: string, isDecoded: boolean) => string): string =>
  path
    .split("/")
    .map((part) => {
      const written = withoutSecretsAsWritten(part);
      const read = decodedParts(written);
      const shown = hide(read, read !== written);
      return shown === read ? written : encodeURI(shown).replaceAll(/[/?#]/g, encodeURIComponent);
    })
    .join("/");
const withoutSecretsInPart = (part: string): string =>
  withoutKeysOf(withoutSecretFields(withoutLogin(part)));
const asInPath = (words: string): string[] => [words, words.replaceAll("\\", "/")];
const withoutSecretParts = (path: string, typed: readonly string[]): string =>
  inEachPart(withoutLogin(withoutTyped(path, typed.flatMap(asInPath), veil)), (read) =>
    masked(withoutSecretsInPart(read), veil),
  );

const sayNothingPrivate = ["about:", "urn:"];
const isOpaque = ({ protocol, pathname }: URL): boolean =>
  !sayNothingPrivate.includes(protocol) && !pathname.startsWith("/");

export function withoutQuery(url: string): string {
  if (!URL.canParse(url)) {
    return "";
  }
  const parsed = new URL(url);
  if (isOpaque(parsed)) {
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
  parsed.username = "";
  parsed.password = "";
  parsed.search = withoutValuesIn(parsed.search);
  parsed.hash = withoutValuesIn(parsed.hash);
  return parsed.href;
}

export const hasHiddenParts = (url: string): boolean =>
  Array.from({ length: mostLayers })
    .reduce<string>((text) => decodedParts(text), url)
    .split(/[/?&#]/)
    .some((part) => part === veil || part.endsWith(`=${veil}`));

export function withoutSecrets(url: string): string {
  if (!URL.canParse(url)) {
    return withoutSecretFields(withoutLogin(url));
  }
  const parsed = new URL(url);
  const [search = "", hash = ""] = [parsed.search, parsed.hash].map((text) =>
    withoutSecretFields(withoutLogin(text)),
  );
  if (isOpaque(parsed)) {
    return parsed.protocol + masked(parsed.pathname, veil) + search + hash;
  }
  parsed.username = "";
  parsed.password = "";
  parsed.pathname = inEachPart(withoutLogin(parsed.pathname), withoutSecretsInPart);
  parsed.search = search;
  parsed.hash = hash;
  return parsed.href;
}

export const withoutSecretsIn = (text: string): string =>
  text.replaceAll(anyUrl, (url) => withoutSecrets(url));
