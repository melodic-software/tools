import { hearAdapter } from "./adapters/hear-adapter.ts";
import { openFeedback } from "./open-feedback.ts";
import { ownScript } from "./own-script.ts";
import { pictureFrom, screenshotModuleAt } from "./picture/load-picture.ts";
import { sessionOverSocket } from "./sessions/over-socket.ts";
import { slicesWithAgent } from "./slices.ts";
import { word } from "./strings.ts";
import { watchPasswords } from "./surface/shown-passwords.ts";

const script = ownScript();
const beside = (name: string): string => new URL(name, script?.src ?? location.href).href;
const takePicture = pictureFrom(screenshotModuleAt(beside("screenshot.js")), {
  wasPassword: watchPasswords(new AbortController().signal),
});

openFeedback({
  session: (around) => ({ ...sessionOverSocket(beside("session"), around), takePicture }),
  adapter: hearAdapter(),
  slices: slicesWithAgent,
  hasAgent: true,
  hasReplies: true,
  hasReceiver: true,
  hasRepository: true,
  sharesKeyboard: script?.tag["sharesKeyboard"] !== undefined,
  marksFrames: true,
  details: ["breadcrumbs", "browser"],
  files: {},
  pictureGaps: word("picture.gaps"),
});
