// The route table: every URL of the app, in one place.
// A handler lives in the file of the slice that owns it (src/routes/<slice>.ts).
// Rules for every handler:
//   - GET never changes state. The two exceptions are counters: GET /r/:slug and GET /r/:slug/go.
//   - POST is only accepted from our own pages (checked in src/index.ts before the handler runs).
//   - Text typed by a person reaches a page only through the h template (src/ui/html.ts), which escapes it.

import * as assets from "./routes/assets";
import * as checkin from "./routes/checkin";
import * as device from "./routes/device";
import * as home from "./routes/home";
import * as host from "./routes/host";
import * as lab from "./routes/lab";
import * as links from "./routes/links";
import * as near from "./routes/near";
import * as profile from "./routes/profile";
import * as referral from "./routes/referral";
import * as stamp from "./routes/stamp";
import * as trust from "./routes/trust";
import type { Handler, Params } from "./types";

export type Route = readonly [method: "GET" | "POST", pattern: string, handler: Handler];

export const routes: readonly Route[] = [
  // slice: foundation
  ["GET", "/", home.home],
  ["GET", "/about", home.about],
  ["GET", "/app.css", assets.appCss],
  ["GET", "/app.js", assets.appJs],
  ["GET", "/apple-touch-icon.png", assets.appleTouchIcon],
  ["GET", "/og.png", assets.ogPicture],

  // slice: events (the host and the door)
  ["GET", "/host", host.hostStart],
  ["POST", "/host", host.hostCreate],
  ["POST", "/events", host.openEvent],
  ["GET", "/e/:event/host", host.hostScreen],
  ["GET", "/e/:event/host/code", host.hostCodeFragment],
  ["GET", "/e/:event/host/room", host.hostRoomFragment],
  ["GET", "/e/:event/host/remove/:person", host.removeConfirm],
  ["POST", "/e/:event/host/remove", host.removePerson],
  ["POST", "/e/:event/host/close", host.closeEvent],
  ["GET", "/c/:code", checkin.checkinLanding],
  ["POST", "/c", checkin.checkinSubmit],
  ["GET", "/e/:event", checkin.eventPage],

  // slice: stamp
  ["GET", "/e/:event/code", stamp.showCode],
  ["GET", "/e/:event/code/live", stamp.showCodeFragment],
  ["GET", "/s/:code", stamp.scanLanding],
  ["POST", "/s", stamp.startStamp],
  ["GET", "/stamps/:stamp", stamp.stampPage],
  ["GET", "/stamps/:stamp/live", stamp.stampFragment],
  ["POST", "/stamps/:stamp/confirm", stamp.confirmStamp],
  ["POST", "/stamps/:stamp/reject", stamp.rejectStamp],

  // slice: profile
  ["GET", "/p/:slug", profile.profilePage],
  ["GET", "/me", profile.mePage],
  ["POST", "/me", profile.updateMe],

  // slice: referral (the supporter's link)
  ["GET", "/me/links", referral.myLinks],
  ["POST", "/referrals", referral.createReferral],
  ["GET", "/r/:slug", referral.referralPage],
  ["GET", "/r/:slug/go", referral.offerClick],

  // slice: links (the link back and the link for people I met)
  ["GET", "/me/site", links.sitePage],
  ["POST", "/me/check-link", links.checkLinkBack],
  ["POST", "/me/met-link", links.setMetLink],

  // slice: trust (the detector on live data)
  ["GET", "/e/:event/host/trust", trust.trustFragment],
  ["POST", "/e/:event/host/detect", trust.runDetector],

  // slice: devices (one account on a second device)
  ["GET", "/me/device", device.devicePage],
  ["GET", "/me/device/live", device.deviceFragment],
  ["GET", "/link/:code", device.linkLanding],
  ["POST", "/link", device.linkSubmit],

  // slice: lab (the detector on a made-up room, as a picture)
  ["GET", "/lab", lab.labPage],

  // slice: near (the distance between two phones)
  ["POST", "/stamps/:stamp/near/token", near.postToken],
  ["GET", "/stamps/:stamp/near", near.getNear],
  ["POST", "/stamps/:stamp/near/distance", near.postDistance],
];

/** Finds the handler for a request. ":name" in a pattern matches one path segment. HEAD is served as GET. */
export function matchRoute(method: string, pathname: string): { handler: Handler; params: Params } | null {
  const wanted = method === "HEAD" ? "GET" : method;
  const parts = pathname.split("/").filter(Boolean);
  for (const [routeMethod, pattern, handler] of routes) {
    if (routeMethod !== wanted) continue;
    const want = pattern.split("/").filter(Boolean);
    if (want.length !== parts.length) continue;
    const params: Params = {};
    let ok = true;
    for (let i = 0; i < want.length && ok; i++) {
      const w = want[i] as string;
      const p = parts[i] as string;
      if (w.startsWith(":")) {
        try {
          params[w.slice(1)] = decodeURIComponent(p);
        } catch {
          ok = false;
        }
      } else if (w !== p) {
        ok = false;
      }
    }
    if (ok) return { handler, params };
  }
  return null;
}
