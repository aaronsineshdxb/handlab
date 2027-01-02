import type { Metadata, Viewport } from "next";
import { Geist, Newsreader, Geist_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "../tokens.css";
import "./globals.css";
import { LiveAnnouncerProvider } from "../components/LiveAnnouncer";

const sans = Geist({
  subsets: ["latin"],
  variable: "--next-font-sans",
});

// Newsreader is a 60KB decorative face used by editorial lesson prompts, the 404
// page, and fatal states. preload:false keeps it off the initial critical path
// while still delivering the woff2 on first use.
const serif = Newsreader({
  subsets: ["latin"],
  variable: "--next-font-serif",
  display: "swap",
  preload: false,
});

const mono = Geist_Mono({
  subsets: ["latin"],
  variable: "--next-font-mono",
});

const ICON_SVG =
  "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20viewBox='0%200%2032%2032'%3E%3Crect%20width='32'%20height='32'%20rx='7'%20fill='%23FCFCF9'/%3E%3Ccircle%20cx='16'%20cy='16'%20r='8'%20fill='%232563eb'/%3E%3Ccircle%20cx='16'%20cy='16'%20r='12'%20fill='none'%20stroke='%232563eb'%20stroke-width='2'%20opacity='.6'/%3E%3C/svg%3E";

export const metadata: Metadata = {
  title: "HANDLAB — 3D Hand Cursor",
  description:
    "Webcam hand tracking → floating 3D cursor (x / y / z). Move your index finger, pinch to click, grab and place objects in 3D space.",
  icons: { icon: ICON_SVG },
};

// iPad: Safari toolbar show/hide + rotation resize the fixed fullscreen
// canvas. viewportFit=cover keeps it edge-to-edge; the engines also listen
// to visualViewport.resize (see lib/engine.ts). themeColor lives here
// (not in metadata) per Next.js viewport API.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FCFCF9" },
    { media: "(prefers-color-scheme: dark)", color: "#11100E" },
  ],
};

// NOTE: scheme allow-list, 0.1791 luminance threshold, and 3:1 focus contrast
// check duplicated from lib/theme.ts (isAccentName, ACCENT_INK_THRESHOLD,
// focusColorFor). Update both when adding a preset or tuning ink/focus.
// Inline because the blocking script cannot import TS.
// If storage is blocked (cookie settings, sandboxed frame) getItem throws and
// the catch below falls back to the OS preference, like resolveTheme() does.
const THEME_INIT = `(function(){try{var t=localStorage.getItem("handlab-theme");if(t!=="dark"&&t!=="light"){t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";}document.documentElement.dataset.theme=t;var ok=["teal","violet","forest","amber","rose","blue","custom"];var s=localStorage.getItem("handlab-scheme");if(ok.indexOf(s)<0){s="blue";}document.documentElement.dataset.accent=s;if(s==="custom"){var c=localStorage.getItem("handlab-accent-custom");if(!/^#[0-9a-fA-F]{6}$/.test(c||"")){c="#2563eb";}var st=document.documentElement.style;var f=function(v){return v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4);};var L=function(h){var m=parseInt(h.slice(1),16);return 0.2126*f(((m>>16)&255)/255)+0.7152*f(((m>>8)&255)/255)+0.0722*f((m&255)/255);};var n=parseInt(c.slice(1),16),r255=(n>>16)&255,g255=(n>>8)&255,b255=n&255,lum=L(c),sl=L(t==="dark"?"#1B1A17":"#FEFEFD"),cr=(Math.max(lum,sl)+0.05)/(Math.min(lum,sl)+0.05),fc=cr>=3?c:(t==="dark"?"#ECEBE6":"#27251E");st.setProperty("--color-accent",c);st.setProperty("--color-focus",fc);st.setProperty("--color-accent-2","color-mix(in oklch, "+c+" 72%, white)");st.setProperty("--color-accent-subtle","rgba("+r255+", "+g255+", "+b255+", 0.14)");st.setProperty("--color-accent-ink",lum>0.1791?"#000000":"#FFFFFF");}}catch(e){var d=false;try{d=window.matchMedia("(prefers-color-scheme: dark)").matches;}catch(m){}document.documentElement.dataset.theme=d?"dark":"light";document.documentElement.dataset.accent="blue";}})();`;

// Analytics only exists on Vercel: self-hosted (`npm start`) loads would
// otherwise 404 /_vercel/insights/script.js on every page.
const ON_VERCEL = !!process.env.VERCEL_ENV;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      data-theme="light"
      data-accent="blue"
      suppressHydrationWarning
      className={`${sans.variable} ${serif.variable} ${mono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body>
        <a className="skip-link" href="#main-content">
          Skip to main content
        </a>
        <LiveAnnouncerProvider>{children}</LiveAnnouncerProvider>
        {ON_VERCEL && <Analytics />}
        {ON_VERCEL && <SpeedInsights />}
      </body>
    </html>
  );
}
