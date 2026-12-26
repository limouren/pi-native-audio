import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { requestForm, TerminalIcon, thingPage } from "@earendil-works/pi-roam/v1/web";
import { ListenKind, messages, SendWav } from "./contract.ts";

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  thingPage(self, ListenKind, {
    title: messages.message("title"), icon: TerminalIcon, views: [], configuration: true,
  });
  requestForm(self, SendWav);
});
