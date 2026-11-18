import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { createApiClient } from "@sketch/api-client";
import { BlenderClassroom } from "./blender-classroom";
import { BlenderLessons } from "./blender-lessons";
import { Editor } from "./editor";
import { copy } from "./i18n/zh-CN";
import { createBlankScene } from "./scene";
import "./studio.css";

const api = createApiClient({ baseUrl: "/api" });
type SceneRecord = Awaited<ReturnType<typeof api.getScene>>;
type Session = { token: string; record: SceneRecord };

function App() {
  const [sceneId] = useState(() => new URLSearchParams(window.location.search).get("scene"));
  const [session, setSession] = useState<Session>();
  const [attempt, setAttempt] = useState(sceneId ? 1 : 0);
  const [failedAttempt, setFailedAttempt] = useState(0);

  useEffect(() => {
    if (attempt === 0) return;
    let current = true;
    async function open() {
      try {
        const { accessToken } = await api.exchangeSso();
        if (!current) return;
        const record = sceneId
          ? await api.getScene(accessToken, sceneId)
          : await api.createScene(accessToken, createBlankScene());
        if (!current) return;
        const url = new URL(window.location.href);
        url.searchParams.set("scene", record.id);
        window.history.replaceState(null, "", url);
        setSession({ token: accessToken, record });
      } catch {
        if (current) setFailedAttempt(attempt);
      }
    }
    void open();
    return () => {
      current = false;
    };
  }, [attempt, sceneId]);

  if (session) return <Editor {...session} api={api} />;
  const failed = failedAttempt > 0 && failedAttempt === attempt;
  const busy = attempt > 0 && !failed;
  return (
    <main className="entry">
      <div className="entry-composition" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
      <section className="entry-copy">
        <p className="eyebrow">
          {copy.product} · {copy.practice}
        </p>
        <h1>{copy.title}</h1>
        <p>{copy.intro}</p>
        {failed && <p role="alert">{copy.openError}</p>}
        <button className="accent" disabled={busy} onClick={() => setAttempt(attempt + 1)}>
          {busy ? copy.loading : failed ? copy.retry : copy.signIn}
        </button>
        <p>
          <a className="blender-course-link" href="/blender">
            {copy.blenderLessons} →
          </a>
        </p>
      </section>
    </main>
  );
}

document.title = copy.product;
const root = document.getElementById("root");
if (root) {
  const isClassroom = window.location.pathname.replace(/\/$/, "") === "/blender";
  const query = new URLSearchParams(window.location.search);
  const library =
    query.get("view") === "library" ||
    /^#(volume|perspective|light|material)$/.test(window.location.hash);
  createRoot(root).render(
    isClassroom ? library ? <BlenderLessons /> : <BlenderClassroom /> : <App />,
  );
}
