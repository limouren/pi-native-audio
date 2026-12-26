import { defineFacet } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes, thingServer } from "@earendil-works/pi-roam/v1/server";
import { ListenKind, SendWav } from "./contract.ts";

export default defineFacet((host, self) => {
  thingServer(host, ListenKind, { implement: () => ({}) });
  serveRequestTypes(self, [SendWav]);
});
