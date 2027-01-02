/**
 * HandLab end-to-end smoke: drives the built app in headless Chromium with a
 * fake webcam and checks the behaviours that have no unit-level coverage: the
 * camera lifecycle against a real getUserMedia stream, the fallback
 * rasterizer's framebuffer, the lessons drawer against a hosted class, the
 * three.js engine's tap-to-close and the touch layout.
 *
 * Prereqs:
 *   - a running server (production preferred):  HANDLAB_HOST_SECRET=... PORT=3100 npm start
 *   - playwright chromium installed:            npx playwright install chromium
 *   - HANDLAB_HOST_SECRET set to the same value when running the smoke script
 *
 * Usage:
 *   node scripts/e2e/smoke.mjs [part] [--url http://127.0.0.1:3100] [--out <dir>]
 *     part             camera | lessons | teacher | webgl | touch | layout | all (default: all)
 *     --url            where the app is served
 *     --out            where screenshots + results.json go (default: a new
 *                      directory under the OS temp dir, printed at the end)
 *
 * Headless Chromium draws WebGL through SwiftShader, so the app picks its WASM
 * fallback engine; the webgl part spoofs the renderer string to put the
 * three.js engine on the same software GL. Frames are slow and slower still on
 * a loaded machine, so the script waits for observable state wherever it can
 * instead of sleeping.
 */

import { chromium } from "playwright";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

const ORIGIN = arg("url", "http://127.0.0.1:3100");
const outDir =
  arg("out", null) ?? mkdtempSync(join(tmpdir(), "handlab-smoke-"));
mkdirSync(outDir, { recursive: true });
const OUT = outDir.endsWith(sep) ? outDir : outDir + sep; // trailing separator, so OUT + "name.png" works
// The part is the only positional argument; skip the values of the flags.
const part =
  process.argv
    .slice(2)
    .filter(
      (a, i, all) =>
        !a.startsWith("--") && !/^--(url|out)$/.test(all[i - 1] ?? ""),
    )[0] ?? "all";

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(
    `${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`,
  );
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  headless: true,
  args: [
    "--use-fake-device-for-media-stream",
    "--use-fake-ui-for-media-stream",
  ],
});

async function openPage(contextOpts = {}, initScript = null) {
  const context = await browser.newContext(contextOpts);
  const page = await context.newPage();
  if (initScript) await page.addInitScript(initScript);
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(ORIGIN + "/");
  await page.waitForFunction(() => !!window.__lab, null, { timeout: 60000 });
  return { context, page, pageErrors };
}
const camButton = (page) =>
  page.locator("header.sc-header button.sc-btn").first();
const camLabel = async (page) => (await camButton(page).textContent())?.trim();
const hud = (page, id) =>
  page.evaluate((i) => document.getElementById(i)?.textContent ?? null, id);
// Resolve once the predicate holds; resolve anyway after the timeout so the
// caller's check can report the state it actually found.
const waitFor = (page, fn, timeout) =>
  page.waitForFunction(fn, null, { timeout, polling: 100 }).catch(() => {});

/* ---------------- fallback engine: rendering + camera ---------------- */
if (part === "all" || part === "camera") {
  // This MacBook-like viewport at 2x used to clamp to 1890x1080: 13% stretched.
  const { context, page, pageErrors } = await openPage({
    viewport: { width: 1512, height: 982 },
    deviceScaleFactor: 2,
  });
  // The rasterizer loads after the engine; wait for it to size its framebuffer.
  await page.waitForFunction(() => !!window.__lab?.engine?.sw3d, null, {
    timeout: 60000,
  });
  await sleep(700);
  const engine = await page.evaluate(() => ({
    fallback: !!(window.__lab.engine && "sw3d" in window.__lab.engine),
    size: [window.__lab.engine.sw3d?.width, window.__lab.engine.sw3d?.height],
    viewport: [innerWidth, innerHeight],
  }));
  check("fallback engine is selected under SwiftShader", engine.fallback);
  check(
    "rasterizer framebuffer keeps the viewport aspect on a non-16:9 HiDPI screen (was 1890x1080)",
    Math.abs(
      engine.size[0] / engine.size[1] - engine.viewport[0] / engine.viewport[1],
    ) < 0.01,
    `${engine.size.join("x")} for ${engine.viewport.join("x")}`,
  );

  // One of each formerly inside-out solid, plus a cube for reference.
  await page.evaluate(() => {
    const at = (s, x, y, k = 2.2) => ({
      s,
      c: "#2563eb",
      p: [x, y, 0],
      r: [0, 0, 0],
      k: [k, k, k],
    });
    window.__lab.engine.importScene({
      version: 1,
      objects: [
        at("cube", -3.6, 0),
        at("sphere", -1.2, 0),
        at("dome", 1.2, 0),
        at("torus", 3.6, 0),
      ],
      chains: [],
    });
  });
  await sleep(800);
  await page.screenshot({ path: OUT + "e2e-fallback-shapes.png" });
  const exported = await page.evaluate(() =>
    window.__lab.engine.exportScene().objects.map((o) => o.k),
  );
  check(
    "exported scale is uniform on all three axes",
    exported.every((k) => k[0] === k[1] && k[1] === k[2]),
    JSON.stringify(exported[0]),
  );

  // Camera: first start.
  await camButton(page).click({ force: true });
  await page.waitForFunction(
    () =>
      document
        .querySelector("header.sc-header button.sc-btn")
        ?.textContent?.trim() === "Turn off camera",
    null,
    { timeout: 90000 },
  );
  await sleep(2500);
  const tModel1 = await hud(page, "t-model");
  const fps1 = await hud(page, "t-fps");
  check(
    "camera goes live",
    (await hud(page, "t-hand")) !== null && /live/.test(tModel1 ?? ""),
    `${tModel1}`,
  );

  // Restart via #video-dock: fps must not double (a second hand loop used to stack per restart).
  // Wait for the video element to swap to a new MediaStream so we don't
  // resolve on the pre-click "Turn off camera" label before the restart runs.
  await page.evaluate(() => {
    window.__prevCamStream = document.querySelector("video")?.srcObject ?? null;
  });
  await page.locator("#video-dock .video-dock__restart").click({ force: true });
  await page.waitForFunction(
    () => {
      const stream = document.querySelector("video")?.srcObject ?? null;
      return (
        stream !== null &&
        stream !== window.__prevCamStream &&
        document
          .querySelector("header.sc-header button.sc-btn")
          ?.textContent?.trim() === "Turn off camera"
      );
    },
    null,
    { timeout: 90000 },
  );
  // Compare the HUD readout against the actual browser rAF rate over the same
  // post-restart window. Comparing raw fps1 vs fps2 across separate sleeps
  // flakes when cold-start warmup depresses fps1 (e.g. 19 -> 28 fps), whereas
  // a stacked handLoop increments the HUD counter ~2x per rAF regardless of load.
  const fpsCheck = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const el = document.getElementById("t-fps");
        if (!el) {
          resolve({ hudText: null, rafFps: 0 });
          return;
        }
        let rafTicks = 0;
        const t0 = performance.now();
        const tick = (now) => {
          rafTicks++;
          const elapsed = now - t0;
          if (elapsed >= 2200) {
            resolve({
              hudText: el.textContent,
              rafFps: (rafTicks * 1000) / elapsed,
            });
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );
  const fps2 = fpsCheck.hudText;
  const num = (s) => Number((s ?? "").match(/([\d.]+)/)?.[1] ?? NaN);
  check(
    "HUD frame rate is unchanged after a restart",
    fpsCheck.rafFps > 0 &&
      Math.abs(num(fps2) - fpsCheck.rafFps) <=
        Math.max(3, 0.25 * fpsCheck.rafFps),
    `${fps1} -> ${fps2} (actual rAF: ${fpsCheck.rafFps.toFixed(1)} fps)`,
  );

  // A failed restart must keep the working stream (deny the camera first).
  // CDP's Browser.setPermission does not reach a page under the fake-camera
  // flags, so the denial is injected into getUserMedia itself.
  await page.evaluate(() => {
    const orig = navigator.mediaDevices.getUserMedia.bind(
      navigator.mediaDevices,
    );
    navigator.mediaDevices.getUserMedia = (c) =>
      window.__denyCamera
        ? Promise.reject(
            new DOMException("Permission denied", "NotAllowedError"),
          )
        : orig(c);
    window.__denyCamera = true;
  });
  await page.locator("#video-dock .video-dock__restart").click({ force: true });
  await page.waitForFunction(
    () =>
      /keeping your previous stream/i.test(
        document.querySelector('#sc-async-banner[role="alert"]')?.textContent ??
          "",
      ),
    null,
    { timeout: 60000 },
  );
  const bannerText = await hud(page, "sc-async-banner");
  await sleep(600);
  // The old code said "keeping previous stream" after stopping it: verify the
  // stream itself is still live and its frames still advance.
  const live = await page.evaluate(
    () =>
      new Promise((res) => {
        const v = document.querySelector("video");
        const t0 = v.currentTime;
        setTimeout(
          () =>
            res({
              track: v.srcObject?.getTracks()[0]?.readyState ?? "none",
              advanced: v.currentTime > t0 + 0.2,
            }),
          900,
        );
      }),
  );
  check(
    "a failed restart keeps the previous stream really running",
    live.track === "live" &&
      live.advanced &&
      (await camLabel(page)) === "Turn off camera",
    JSON.stringify(live) + " " + bannerText,
  );
  await page.evaluate(() => {
    window.__denyCamera = false;
  });

  // Turning off the camera from the header stops tracks, collapses the dock,
  // clears the error banner, and keeps all placed solids intact.
  const countBeforeStop = await page.evaluate(
    () => window.__lab.engine.exportScene().objects.length,
  );
  await page.evaluate(() => {
    window.__stoppedTrack =
      document.querySelector("video")?.srcObject?.getTracks()[0] ?? null;
  });
  await camButton(page).click({ force: true });
  await waitFor(
    page,
    () =>
      document
        .querySelector("header.sc-header button.sc-btn")
        ?.textContent?.trim() === "Enable hand tracking" &&
      document.querySelector("video")?.srcObject === null,
    15000,
  );
  const stopState = await page.evaluate(() => ({
    trackState: window.__stoppedTrack?.readyState ?? "none",
    srcNull: document.querySelector("video")?.srcObject === null,
    dockCollapsed: document
      .querySelector("#video-dock")
      ?.classList.contains("is-collapsed"),
    bannerGone: !document.querySelector('#sc-async-banner[role="alert"]'),
    tModel: document.getElementById("t-model")?.textContent?.trim() ?? "",
    count: window.__lab.engine.exportScene().objects.length,
  }));
  check(
    "Turn off camera stops tracks, collapses dock, and preserves scene",
    stopState.trackState === "ended" &&
      stopState.srcNull &&
      stopState.dockCollapsed &&
      stopState.bannerGone &&
      stopState.tModel === "Camera off" &&
      stopState.count === countBeforeStop,
    JSON.stringify(stopState),
  );

  // Re-enable camera so we can verify track-ended recovery next.
  await camButton(page).click({ force: true });
  await page.waitForFunction(
    () =>
      document
        .querySelector("header.sc-header button.sc-btn")
        ?.textContent?.trim() === "Turn off camera",
    null,
    { timeout: 90000 },
  );

  // A track that ends on its own (camera unplugged, privacy switch) must be noticed.
  await page.evaluate(() => {
    document
      .querySelector("video")
      .srcObject.getVideoTracks()[0]
      .dispatchEvent(new Event("ended"));
  });
  await waitFor(
    page,
    () =>
      document
        .querySelector("header.sc-header button.sc-btn")
        ?.textContent?.trim() === "Enable hand tracking" &&
      /mouse fallback/.test(
        document.getElementById("t-model")?.textContent ?? "",
      ),
    15000,
  );
  check(
    "an ended camera track returns input to the mouse",
    (await camLabel(page)) === "Enable hand tracking" &&
      /mouse fallback/.test((await hud(page, "t-model")) ?? ""),
    `${await camLabel(page)} / ${await hud(page, "t-model")}`,
  );

  // An impatient double-click must not cancel its own start.
  // From a fresh page so the camera is idle (the old code stayed "live" above).
  await page.reload();
  await page.waitForFunction(() => !!window.__lab?.engine?.sw3d, null, {
    timeout: 60000,
  });
  await sleep(500);
  // Like a person: far enough apart for the label to have become "Cancel".
  // Clicked from inside the page: an awaited DevTools click only returns once
  // the page has processed it, so on a loaded machine the second click reached
  // the button well past the 500 ms after which it counts as a deliberate Cancel.
  await page.evaluate(() => {
    const btn = document.querySelector("header.sc-header button.sc-btn");
    btn.click();
    setTimeout(() => btn.click(), 150);
  });
  await waitFor(
    page,
    () =>
      document
        .querySelector("header.sc-header button.sc-btn")
        ?.textContent?.trim() === "Turn off camera" &&
      /live/.test(document.getElementById("t-model")?.textContent ?? ""),
    90000,
  );
  check(
    "a double-click on Enable hand tracking does not cancel its own start",
    (await camLabel(page)) === "Turn off camera" &&
      /live/.test((await hud(page, "t-model")) ?? ""),
    `${await camLabel(page)} / ${await hud(page, "t-model")}`,
  );

  check(
    "no uncaught page errors (fallback run)",
    pageErrors.length === 0,
    pageErrors.join(" | "),
  );
  await context.close();
}

/* ---------------- lessons drawer with a real class ---------------- */
if (part === "all" || part === "lessons") {
  const lesson = {
    id: "smoke-lesson",
    title: "Smoke Lesson",
    level: "intro",
    objectives: ["o"],
    steps: [
      { id: "s1", title: "Step one", prompt: "p1", level: "intro", checks: [] },
      {
        id: "s2",
        title: "Step two",
        prompt: "p2",
        level: "intro",
        hint: "It is the second one.",
        checks: [
          {
            kind: "quiz",
            question: "Pick the right one",
            options: ["wrong", "right"],
            answer: 1,
          },
        ],
      },
      {
        id: "s3",
        title: "Step three",
        prompt: "p3",
        level: "intro",
        checks: [{ kind: "place-count", shape: "cube", count: 1 }],
      },
    ],
  };
  const hosted = await (
    await fetch(ORIGIN + "/api/class/host", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: ORIGIN,
        "x-host-secret": process.env.HANDLAB_HOST_SECRET ?? "",
      },
      body: JSON.stringify({ lesson }),
    })
  ).json();
  const roster = async () => {
    const s = await (
      await fetch(`${ORIGIN}/api/class/state?code=${hosted.code}`, {
        headers: { "x-host-token": hosted.token },
      })
    ).json();
    return {
      step: s.students[0]?.progress?.["smoke-lesson"] ?? null,
      students: s.students,
    };
  };
  // Progress is uploaded after the answer, so poll the roster for it.
  const rosterUntil = async (pred, timeoutMs = 20000) => {
    const t0 = Date.now();
    for (;;) {
      const r = await roster();
      if (pred(r) || Date.now() - t0 > timeoutMs) return r;
      await sleep(250);
    }
  };

  try {
    const { context, page, pageErrors } = await openPage({
      viewport: { width: 1280, height: 720 },
    });
    const rail = 'nav.sc-rail button[aria-label="Lessons"]';
    const joined = () =>
      page.waitForFunction(
        () =>
          document.querySelector("#sc-drawer-lessons .class-card__code")
            ?.textContent?.length === 5,
        null,
        { timeout: 15000 },
      );
    const openLessons = async () => {
      await page.click(rail, { force: true });
      await page.waitForSelector("#sc-drawer-lessons .lesson-panel", {
        timeout: 10000,
      });
      await sleep(400);
    };
    const closeLessons = async () => {
      await page.keyboard.press("Escape");
      await page.waitForSelector("#sc-drawer-lessons", {
        state: "detached",
        timeout: 10000,
      });
      await sleep(300);
    };
    const panelText = async () =>
      (await page.textContent("#sc-drawer-lessons .lesson-panel")) ?? "";

    await openLessons();
    await page.click('#sc-drawer-lessons button:has-text("Join a class")');
    await page.fill('input[aria-label="Class code"]', hosted.code);
    await page.fill('input[aria-label="Your name"]', "Smoke");
    await page.click('#sc-drawer-lessons button:has-text("Join")');
    await joined();
    await sleep(600);
    check(
      "joining a class starts the assigned lesson at step 1",
      /Step 1[\s\S]*Step one/.test(await panelText()),
      (await panelText()).match(/Step \d+/)?.[0],
    );

    // Step 2: a wrong answer reveals the hint, which must reach the roster.
    await page.click('#sc-drawer-lessons button:has-text("Next")');
    await sleep(300);
    await page.click('#sc-drawer-lessons button:has-text("wrong")');
    let r = await rosterUntil((r) => r.step?.hintsUsed === 1);
    check(
      "a wrong answer counts as a revealed hint on the roster",
      r.step?.hintsUsed === 1,
      JSON.stringify(r.step),
    );
    await page.click('#sc-drawer-lessons button:has-text("right")');
    r = await rosterUntil(
      (r) => r.step?.stepIdx === 1 && r.step?.done === false,
    );
    check(
      "an answered intermediate step is recorded but not done",
      r.step?.stepIdx === 1 &&
        r.step?.done === false &&
        Math.abs(r.step?.score - 2 / 3) < 1e-6,
      JSON.stringify(r.step),
    );

    // Step 3: a scene-only step records once its check passes.
    await page.click('#sc-drawer-lessons button:has-text("Next")');
    await sleep(300);
    const before = (await roster()).step;
    await closeLessons();
    await page.locator("#scene").focus();
    await page.keyboard.press("1"); // cube
    await sleep(200);
    const cubeByKey = await page.evaluate(() =>
      /^Cube/i.test(document.querySelector(".sc-params")?.textContent ?? ""),
    );
    check("number keys select shapes on the fallback engine", cubeByKey);
    if (!cubeByKey)
      await page.evaluate(() => window.__lab.engine.setShape("cube"));
    await page.mouse.move(640, 300);
    await page.keyboard.press("p"); // place at the cursor
    r = await rosterUntil(
      (r) => r.step?.stepIdx === 2 && r.step?.done === true,
    );
    check(
      "a scene-only step is recorded when its check passes",
      r.step?.stepIdx === 2 && r.step?.done === true && r.step?.score === 1,
      `before ${JSON.stringify(before)} after ${JSON.stringify(r.step)}`,
    );

    // Re-opening the drawer must not throw the student back to step 1.
    await openLessons();
    await joined();
    await page.click('#sc-drawer-lessons button:has-text("Back")');
    await sleep(300);
    const onStep = /Step 2[\s\S]*Step two/.test(await panelText());
    await closeLessons();
    await openLessons();
    await joined();
    await sleep(600); // let the mount re-join land: it used to restart the lesson
    const stillStep2 = /Step 2[\s\S]*Step two/.test(await panelText());
    // Browse tab: switch to All lessons, select Courses, then close + reopen.
    await page.click('#sc-drawer-lessons button:has-text("All lessons")');
    await sleep(200);
    const tabs = page.locator(
      '#sc-drawer-lessons [aria-label="Browse mode"] button',
    );
    await tabs.nth(1).click();
    await sleep(200);
    await closeLessons();
    await openLessons();
    await joined();
    await sleep(400);
    const coursesKept =
      (await tabs.nth(1).getAttribute("aria-pressed")) === "true";
    check(
      "re-opening the drawer keeps the student on their step",
      onStep && stillStep2,
    );
    check("re-opening the drawer keeps the Courses tab", coursesKept);

    const local = await page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("handlab.progress.v1") ?? "{}")[
          "smoke-lesson"
        ],
    );
    check(
      "local progress record is lesson-level",
      local?.done === true && local?.stepIdx === 2 && local?.score === 1,
      JSON.stringify(local),
    );
    check(
      "no uncaught page errors (lessons run)",
      pageErrors.length === 0,
      pageErrors.join(" | "),
    );
    await context.close();

    // Steps this browser already recorded are never recorded again, so joining
    // has to upload them: the roster used to show nothing for this student.
    const late = await openPage(
      {},
      `localStorage.setItem("handlab.progress.v1", ${JSON.stringify(
        JSON.stringify({ "smoke-lesson": local }),
      )})`,
    );
    await late.page.click(rail, { force: true });
    await late.page.click('#sc-drawer-lessons button:has-text("Join a class")');
    await late.page.fill('input[aria-label="Class code"]', hosted.code);
    await late.page.fill('input[aria-label="Your name"]', "Zed");
    await late.page.click('#sc-drawer-lessons button:has-text("Join")');
    const zed = (r) =>
      r.students.find((s) => s.name === "Zed")?.progress["smoke-lesson"];
    r = await rosterUntil((r) => zed(r)?.done === true);
    check(
      "joining uploads progress this browser already recorded",
      zed(r)?.done === true && zed(r)?.stepIdx === 2,
      JSON.stringify(zed(r)),
    );
    await late.context.close();
  } finally {
    // Never leave the smoke class on the server, even when a check throws.
    await fetch(ORIGIN + "/api/class/close", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: hosted.code, token: hosted.token }),
    });
  }
}

/* ---------------- teacher desk: keyboard focus transitions ---------------- */
if (part === "all" || part === "teacher") {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  const activeInfo = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      return {
        tag: el?.tagName ?? null,
        ariaLabel: el?.getAttribute("aria-label") ?? null,
        text: el?.textContent?.trim() ?? null,
        tabIndex: el instanceof HTMLElement ? el.tabIndex : null,
      };
    });

  let openHosted = null;
  try {
    await page.goto(ORIGIN + "/teacher");
    await page.waitForSelector('section[aria-label="Host a class"]', {
      timeout: 30000,
    });

    // 1. Import a lesson JSON, then activate "Use built-in" with Enter.
    const customLesson = {
      id: "teacher-focus-smoke",
      title: "Teacher Focus Smoke",
      level: "intro",
      objectives: ["o"],
      steps: [
        {
          id: "s1",
          title: "Step one",
          prompt: "p1",
          level: "intro",
          checks: [],
        },
      ],
    };
    await page.locator('input[type="file"]').setInputFiles({
      name: "teacher-focus-smoke.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(customLesson)),
    });
    const useBuiltInBtn = page.locator('button:has-text("Use built-in")');
    await useBuiltInBtn.waitFor({ state: "visible", timeout: 10000 });
    await useBuiltInBtn.focus();
    await page.keyboard.press("Enter");
    await useBuiltInBtn.waitFor({ state: "detached", timeout: 10000 });
    const afterUseBuiltIn = await activeInfo();
    check(
      "teacher desk: Use built-in keeps focus on Lesson to assign select",
      afterUseBuiltIn.tag === "SELECT" &&
        afterUseBuiltIn.ariaLabel === "Lesson to assign",
      JSON.stringify(afterUseBuiltIn),
    );

    // 2. Host a class with Enter -> focus lands on Live class section.
    await page.fill(
      'input[type="password"]',
      process.env.HANDLAB_HOST_SECRET ?? "",
    );
    const hostBtn = page.locator('button:has-text("Host a class")');
    await hostBtn.focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector('section[aria-label="Live class"]', {
      timeout: 15000,
    });
    const afterHost = await activeInfo();
    check(
      "teacher desk: Host a class moves focus to Live class section",
      afterHost.tag === "SECTION" &&
        afterHost.ariaLabel === "Live class" &&
        afterHost.tabIndex === -1,
      JSON.stringify(afterHost),
    );
    await page.screenshot({ path: OUT + "e2e-teacher-live-focus.png" });

    // 3. Close class with Enter -> confirm inline -> focus moves to Start a new class button.
    const closeBtn = page.locator('button:has-text("Close class")');
    await closeBtn.focus();
    await page.keyboard.press("Enter");
    const confirmCloseBtn = page.locator('button:has-text("Confirm close")');
    await confirmCloseBtn.waitFor({ state: "visible", timeout: 10000 });
    await confirmCloseBtn.focus();
    await page.keyboard.press("Enter");
    const startNewClassBtn = page.locator(
      'button:has-text("Start a new class")',
    );
    await startNewClassBtn.waitFor({ state: "visible", timeout: 15000 });
    const afterClose = await activeInfo();
    check(
      "teacher desk: Close class moves focus to Start a new class button",
      afterClose.tag === "BUTTON" && afterClose.text === "Start a new class",
      JSON.stringify(afterClose),
    );
    await page.screenshot({ path: OUT + "e2e-teacher-closed-focus.png" });

    // 4. Start a new class with Enter -> focus returns to Lesson to assign select.
    await page.keyboard.press("Enter");
    await page.waitForSelector('section[aria-label="Host a class"]', {
      timeout: 10000,
    });
    const afterStartAnother = await activeInfo();
    check(
      "teacher desk: Start a new class returns focus to Lesson to assign select",
      afterStartAnother.tag === "SELECT" &&
        afterStartAnother.ariaLabel === "Lesson to assign",
      JSON.stringify(afterStartAnother),
    );

    // 5. Host again and activate Leave this class view with Enter -> confirm inline -> focus returns to select.
    await hostBtn.focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector('section[aria-label="Live class"]', {
      timeout: 15000,
    });
    openHosted = await page.evaluate(() => {
      const raw = localStorage.getItem("handlab.teacher.v1");
      return raw ? JSON.parse(raw) : null;
    });
    const unbindBtn = page.locator('button:has-text("Leave this class view")');
    await unbindBtn.focus();
    await page.keyboard.press("Enter");
    const confirmUnbindBtn = page.locator('button:has-text("Confirm unbind")');
    await confirmUnbindBtn.waitFor({ state: "visible", timeout: 10000 });
    await confirmUnbindBtn.focus();
    await page.keyboard.press("Enter");
    await page.waitForSelector('section[aria-label="Host a class"]', {
      timeout: 10000,
    });
    const afterUnbind = await activeInfo();
    check(
      "teacher desk: Leave this class view returns focus to Lesson to assign select",
      afterUnbind.tag === "SELECT" &&
        afterUnbind.ariaLabel === "Lesson to assign",
      JSON.stringify(afterUnbind),
    );

    check(
      "no uncaught page errors (teacher run)",
      pageErrors.length === 0,
      pageErrors.join(" | "),
    );
  } finally {
    if (openHosted?.code && openHosted?.token) {
      await fetch(ORIGIN + "/api/class/close", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          code: openHosted.code,
          token: openHosted.token,
        }),
      }).catch(() => {});
    }
    await context.close();
  }
}

/* ---------------- three.js engine on SwiftShader: tap-to-close ---------------- */
if (part === "all" || part === "webgl") {
  const spoof = () => {
    for (const K of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const orig = K.prototype.getParameter;
      K.prototype.getParameter = function (p) {
        if (p === 37445)
          return "ANGLE (NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0)";
        if (p === 37446) return "Google Inc.";
        return orig.call(this, p);
      };
    }
  };
  const { context, page, pageErrors } = await openPage(
    { viewport: { width: 1280, height: 720 } },
    spoof,
  );
  await page.waitForFunction(
    () => !!window.__lab && !window.__lab.engine,
    null,
    { timeout: 60000 },
  );
  check("WebGL engine runs when the renderer string is not software", true);
  await page.locator("#scene").focus();
  await page.keyboard.press("l");
  await sleep(300);
  // Well outside the 1-unit grab radius of the hero solid at the centre (~119px/unit).
  const pts = [
    [330, 520],
    [950, 520],
    [640, 120],
  ];
  console.log("INFO  after L:", await hud(page, "toast"));
  // The cursor eases toward the pointer, so wait until it has actually arrived
  // before pressing. A fixed sleep flakes when the machine is loaded: the
  // engine clamps dt to 50 ms, so slow frames close less distance per second.
  const tap = async (x, y) => {
    await page.mouse.move(x, y);
    await page.waitForFunction(
      () => {
        const l = window.__lab;
        return l.cursor.position.distanceTo(l.target) < 0.01;
      },
      null,
      { timeout: 45000, polling: 100 },
    );
    // Press and release inside the page. Through the DevTools protocol the
    // release is only sent once the page has processed the press, so on a
    // loaded machine an 80 ms press reached the engine as a 400 ms one, which
    // is a long press, not a tap.
    await page.evaluate(() => {
      const canvas = document.getElementById("scene");
      const init = {
        bubbles: true,
        cancelable: true,
        button: 0,
        pointerId: 1,
        pointerType: "mouse",
        isPrimary: true,
      };
      canvas.dispatchEvent(
        new PointerEvent("pointerdown", { ...init, buttons: 1 }),
      );
      canvas.dispatchEvent(
        new PointerEvent("pointerup", { ...init, buttons: 0 }),
      );
    });
    await sleep(250);
  };
  for (const [x, y] of pts) await tap(x, y);
  let chains = await page.evaluate(() =>
    window.__lab.polylines.map((p) => p.pts.length),
  );
  check(
    "three taps draw a three-point chain",
    chains.length === 1 && chains[0] === 3,
    JSON.stringify(chains),
  );
  await tap(pts[0][0], pts[0][1]);
  const closedLoop = await page.evaluate(() => {
    const p = window.__lab.polylines[0];
    return {
      closed: Boolean(p?.closed),
      length: p?.pts?.length ?? 0,
    };
  });
  check(
    "tapping the first point closes the loop",
    closedLoop.closed && closedLoop.length === 4,
    `closed=${closedLoop.closed} / chain length ${closedLoop.length}`,
  );
  check(
    "no uncaught page errors (WebGL run)",
    pageErrors.length === 0,
    pageErrors.join(" | "),
  );
  await context.close();
}

/* ---------------- touch layout: preview vs dimension pill ---------------- */
if (part === "all" || part === "touch") {
  const { context, page } = await openPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });
  const coarse = await page.evaluate(
    () => matchMedia("(pointer: coarse)").matches,
  );
  const toggle = page.locator("nav.sc-rail button[aria-pressed]").first();
  await toggle.click({ force: true });
  // The dock eases into place, so read the layout once it has stopped moving.
  const measure = () =>
    page.evaluate(() => {
      const r = (sel) => {
        const b = document.querySelector(sel)?.getBoundingClientRect();
        return b
          ? [
              Math.round(b.left),
              Math.round(b.top),
              Math.round(b.right),
              Math.round(b.bottom),
            ]
          : null;
      };
      return {
        dock: r("#video-dock"),
        params: r(".sc-params"),
        open: !document
          .querySelector("#video-dock")
          ?.classList.contains("is-collapsed"),
      };
    });
  let rects = await measure();
  for (let i = 0; i < 40; i++) {
    await sleep(250);
    const next = await measure();
    if (JSON.stringify(next) === JSON.stringify(rects)) break;
    rects = next;
  }
  const [dx0, dy0, dx1, dy1] = rects.dock ?? [];
  const [px0, py0, px1, py1] = rects.params ?? [];
  const overlap =
    rects.dock &&
    rects.params &&
    dx0 < px1 &&
    dx1 > px0 &&
    dy0 < py1 &&
    dy1 > py0;
  console.log(
    `INFO  coarse pointer: ${coarse}; dock ${rects.dock} params ${rects.params} preview open: ${rects.open}`,
  );
  check(
    "touch layout: the camera preview does not cover the dimension pill",
    rects.open && coarse ? !overlap : true,
    JSON.stringify(rects),
  );
  await page.screenshot({ path: OUT + "e2e-touch.png" });
  await context.close();
}

/* ---------------- layout geometry: showcase rail + VR palette ---------------- */
if (part === "all" || part === "layout") {
  // 1. Desktop / (1440x900): all 8 rail pills fit on one row with zero label overflow.
  {
    const { context, page, pageErrors } = await openPage({
      viewport: { width: 1440, height: 900 },
    });
    await page.waitForSelector("nav.sc-rail .sc-fab", { timeout: 15000 });
    await sleep(300);
    const desktopRail = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll("nav.sc-rail .sc-fab")];
      const rows = new Set(
        buttons.map((b) => Math.round(b.getBoundingClientRect().top / 4)),
      );
      const overflows = [];
      for (const b of buttons) {
        const label = b.querySelector("i");
        if (!label) continue;
        const br = b.getBoundingClientRect();
        const lr = label.getBoundingClientRect();
        if (
          lr.left < br.left + 1 ||
          lr.right > br.right - 1 ||
          label.scrollWidth > label.clientWidth + 1
        ) {
          overflows.push({
            text: label.textContent?.trim(),
            btn: [Math.round(br.left), Math.round(br.right)],
            lbl: [Math.round(lr.left), Math.round(lr.right)],
          });
        }
      }
      return { count: buttons.length, rows: rows.size, overflows };
    });
    check(
      "desktop showcase rail: 8 pills fit on a single row with zero label overflow",
      desktopRail.count === 8 &&
        desktopRail.rows === 1 &&
        desktopRail.overflows.length === 0,
      JSON.stringify(desktopRail),
    );
    await page.screenshot({ path: OUT + "e2e-desktop-rail.png" });
    check(
      "no uncaught page errors (desktop layout run)",
      pageErrors.length === 0,
      pageErrors.join(" | "),
    );
    await context.close();
  }

  // 2. Mobile / (390x844): 8 rail pills form a single-row scrollable dock with >= 44px touch targets and zero page overflow.
  {
    const { context, page, pageErrors } = await openPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    await page.waitForSelector("nav.sc-rail .sc-fab", { timeout: 15000 });
    await sleep(300);
    const mobileRail = await page.evaluate(() => {
      const rail = document.querySelector("nav.sc-rail");
      const buttons = [...document.querySelectorAll("nav.sc-rail .sc-fab")];
      const byRow = new Map();
      const overflows = [];
      const tooSmall = [];
      for (const b of buttons) {
        const br = b.getBoundingClientRect();
        const rowKey = Math.round(br.top / 6);
        byRow.set(rowKey, (byRow.get(rowKey) ?? 0) + 1);
        if (br.width < 44 || br.height < 44) {
          tooSmall.push({
            text: b.textContent?.trim(),
            w: Math.round(br.width),
            h: Math.round(br.height),
          });
        }
        const label = b.querySelector("i");
        if (label) {
          const lr = label.getBoundingClientRect();
          if (
            lr.left < br.left + 1 ||
            lr.right > br.right - 1 ||
            label.scrollWidth > label.clientWidth + 1
          ) {
            overflows.push({
              text: label.textContent?.trim(),
              btn: [Math.round(br.left), Math.round(br.right)],
              lbl: [Math.round(lr.left), Math.round(lr.right)],
            });
          }
        }
      }
      return {
        count: buttons.length,
        rowCounts: [...byRow.values()],
        scrollable: !!rail && rail.scrollWidth > rail.clientWidth,
        pageOverflow:
          document.documentElement.scrollWidth > window.innerWidth + 1,
        overflows,
        tooSmall,
      };
    });
    check(
      "mobile showcase rail: 8 pills form a single-row scrollable dock with zero overflow and >= 44px targets",
      mobileRail.count === 8 &&
        mobileRail.rowCounts.length === 1 &&
        mobileRail.rowCounts[0] === 8 &&
        mobileRail.scrollable &&
        !mobileRail.pageOverflow &&
        mobileRail.overflows.length === 0 &&
        mobileRail.tooSmall.length === 0,
      JSON.stringify(mobileRail),
    );
    await page.screenshot({ path: OUT + "e2e-mobile-rail.png" });
    check(
      "no uncaught page errors (mobile layout run)",
      pageErrors.length === 0,
      pageErrors.join(" | "),
    );
    await context.close();
  }

  // 3. Desktop /vr (1440x900): widened palette, zero shape label overflow, unclipped Place Cube, scroll cue.
  {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    await page.goto(ORIGIN + "/vr");
    await page.waitForSelector("#vr-toolbar .shape-grid .shape-btn", {
      timeout: 30000,
    });
    await sleep(400);
    const vrLayout = await page.evaluate(() => {
      const toolbar = document.getElementById("vr-toolbar");
      const tr = toolbar.getBoundingClientRect();
      const shapeOverflows = [];
      for (const btn of toolbar.querySelectorAll(".shape-grid .shape-btn")) {
        const br = btn.getBoundingClientRect();
        const label = btn.querySelector("span:last-child");
        if (!label) continue;
        const lr = label.getBoundingClientRect();
        if (
          lr.left < br.left + 1 ||
          lr.right > br.right - 1 ||
          label.scrollWidth > label.clientWidth + 1
        ) {
          shapeOverflows.push({
            text: label.textContent?.trim(),
            btn: [Math.round(br.left), Math.round(br.right)],
            lbl: [Math.round(lr.left), Math.round(lr.right)],
          });
        }
      }
      const placeBtn = [...toolbar.querySelectorAll("button")].find((b) =>
        /^Place\s/i.test(b.textContent?.trim() ?? ""),
      );
      const pr = placeBtn?.getBoundingClientRect() ?? null;
      const placeVisible =
        !!pr &&
        pr.top >= tr.top &&
        pr.bottom <= tr.bottom &&
        pr.bottom <= window.innerHeight;
      const hasOverflow = toolbar.scrollHeight > toolbar.clientHeight + 2;
      const scrollCueActive =
        toolbar.getAttribute("data-scroll-more") === "true";
      return {
        toolbarWidth: Math.round(tr.width),
        shapeOverflows,
        placeVisible,
        placeRect: pr ? [Math.round(pr.top), Math.round(pr.bottom)] : null,
        toolbarRect: [Math.round(tr.top), Math.round(tr.bottom)],
        hasOverflow,
        scrollCueActive,
      };
    });
    check(
      "VR palette: widened toolbar with zero shape label overflow",
      vrLayout.toolbarWidth >= 218 && vrLayout.shapeOverflows.length === 0,
      JSON.stringify({
        width: vrLayout.toolbarWidth,
        overflows: vrLayout.shapeOverflows,
      }),
    );
    check(
      "VR palette: Place Cube button is not clipped at the 900px fold",
      vrLayout.placeVisible,
      JSON.stringify({
        placeRect: vrLayout.placeRect,
        toolbarRect: vrLayout.toolbarRect,
      }),
    );
    await page.screenshot({ path: OUT + "e2e-vr-palette.png" });
    if (vrLayout.hasOverflow) {
      await page.evaluate(() => {
        const toolbar = document.getElementById("vr-toolbar");
        toolbar.scrollTop = toolbar.scrollHeight;
      });
      await sleep(150);
      const scrollCueAtBottom = await page.evaluate(
        () =>
          document
            .getElementById("vr-toolbar")
            ?.getAttribute("data-scroll-more") === "true",
      );
      check(
        "VR palette: bottom scroll cue shows when overflowing and hides at bottom",
        vrLayout.scrollCueActive && !scrollCueAtBottom,
        `initial=${vrLayout.scrollCueActive}, atBottom=${scrollCueAtBottom}`,
      );
    }
    check(
      "no uncaught page errors (VR layout run)",
      pageErrors.length === 0,
      pageErrors.join(" | "),
    );
    await context.close();
  }
}

await browser.close();
const failed = results.filter((r) => !r.ok);
writeFileSync(OUT + "results.json", JSON.stringify(results, null, 2));
console.log(
  `\n${results.length - failed.length}/${results.length} checks passed`,
);
console.log(`screenshots + results.json: ${OUT}`);
process.exit(failed.length ? 1 : 0);
