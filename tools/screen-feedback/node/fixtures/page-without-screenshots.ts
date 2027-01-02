import { openInPage } from "../../browser/in-page.ts";

openInPage({
  storageName: "without screenshots",
  destination: "nobody",
  delivery: () => ({
    outlivesPage: () => false,
    send: () => Promise.resolve({ status: "unknown" }),
  }),
});
