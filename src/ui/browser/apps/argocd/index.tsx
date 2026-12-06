import { useEffect, useRef, useState } from "react";
import type { AppPageProps } from "../../Browser";
import { AppDetail } from "./AppDetail";
import { Apps } from "./Apps";
import type { ArgoPage, Ctx } from "./common";
import { Login, NotFound, Settings, UserInfo } from "./Pages";

const LIVE_LIMIT = 45; // polls (2 s of simulated time each) before live updates pause

/** Argo CD's web UI, drawn from the page models argocd-server sends; actions call its REST API. */
export default function ArgoCd({
  page: raw,
  url,
  navigate,
  api,
}: AppPageProps) {
  const p = raw as unknown as ArgoPage;
  const [toasts, setToasts] = useState<
    { id: number; text: string; kind: "error" | "success" }[]
  >([]);
  const [nav, setNav] = useState(false);
  const [live, setLive] = useState(true);
  const polls = useRef(0);
  const notify: Ctx["notify"] = (text, kind = "error") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  };
  const ctx: Ctx = { p, url, navigate, api, notify };
  const path = new URL(url).pathname;

  // While something is progressing, the UI watches it (like the real UI's live updates): 2 s per poll.
  useEffect(() => {
    polls.current = 0;
  }, [path]);
  useEffect(() => {
    if (!p.progressing || !live || polls.current >= LIVE_LIMIT) return;
    const t = setTimeout(() => {
      polls.current += 1;
      api("GET", "/api/v1/session/userinfo", undefined, { wait: 2 });
      navigate(url);
    }, 1200);
    return () => clearTimeout(t);
  });

  if (p.page === "login")
    return (
      <div className="ac ac-login-page">
        <Login ctx={ctx} />
      </div>
    );
  const items: [string, string, string][] = [
    ["/applications", "▦", "Applications"],
    ["/settings", "⚙", "Settings"],
    ["/user-info", "👤", "User Info"],
  ];
  const paused = p.progressing && (!live || polls.current >= LIVE_LIMIT);
  return (
    <div className="ac">
      <div className="ac-shell">
        <nav className={`ac-side${nav ? " open" : ""}`} aria-label="Argo CD">
          <div className="ac-logo">
            <span aria-hidden>🐙</span>
            <div>
              <strong>Argo</strong>
              <small>{p.version.split("+")[0]}</small>
            </div>
            <button
              type="button"
              className="ac-menu-btn"
              aria-label="Menu"
              aria-expanded={nav}
              onClick={() => setNav(!nav)}
            >
              ☰
            </button>
          </div>
          <ul>
            {items.map(([to, icon, label]) => (
              <li key={to}>
                <button
                  type="button"
                  className={
                    path.startsWith(to) ||
                    (to === "/applications" && path === "/")
                      ? "active"
                      : ""
                  }
                  onClick={() => navigate(to)}
                >
                  <i aria-hidden>{icon}</i>
                  <span>{label}</span>
                </button>
              </li>
            ))}
            <li>
              <button
                type="button"
                onClick={() => {
                  api("DELETE", "/api/v1/session", undefined, { read: true });
                  navigate("/login");
                }}
              >
                <i aria-hidden>⎋</i>
                <span>Log out</span>
              </button>
            </li>
          </ul>
        </nav>
        <div className="ac-main">
          {p.progressing && (
            <div className="ac-live" role="status">
              {paused ? (
                <>
                  Live updates paused.{" "}
                  <button
                    type="button"
                    className="ac-link"
                    onClick={() => {
                      polls.current = 0;
                      setLive(true);
                      navigate(url);
                    }}
                  >
                    Resume
                  </button>
                </>
              ) : (
                <>
                  <i className="spin" aria-hidden>
                    ◌
                  </i>{" "}
                  Watching: simulated time passes while something is
                  progressing.{" "}
                  <button
                    type="button"
                    className="ac-link"
                    onClick={() => setLive(false)}
                  >
                    Pause
                  </button>
                </>
              )}
            </div>
          )}
          {p.page === "apps" && <Apps ctx={ctx} />}
          {p.page === "app" && <AppDetail ctx={ctx} />}
          {p.page === "app-missing" && (
            <NotFound
              ctx={ctx}
              text={`Application "${p.name}" does not exist.`}
            />
          )}
          {p.page === "user-info" && <UserInfo ctx={ctx} />}
          {p.page === "settings" && <Settings ctx={ctx} />}
          {p.page === "not-found" && (
            <NotFound ctx={ctx} text="Page not found." />
          )}
        </div>
      </div>
      <div className="ac-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`ac-toast ${t.kind}`}
            role={t.kind === "error" ? "alert" : "status"}
          >
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
