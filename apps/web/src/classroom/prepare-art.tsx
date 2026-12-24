import "./prepare-art.css";

import tools from "./desk-tools.svg?raw";

/** Each object stays on the same sheet while the assistant connects. */
export function PrepareArt({ connected, waiting }: { connected: boolean; waiting: boolean }) {
  return (
    <div className="prepare-art" data-mode={connected ? "portrait" : waiting ? "gather" : "tools"}>
      <div style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: tools }} />
      <div className="prepare-photo" aria-hidden={!connected}>
        <img
          src={import.meta.env.BASE_URL + "blender-lessons/levels/prepare-nattier.jpg"}
          alt="画家手持画笔和调色板"
        />
        <span>路易·托凯《画家纳蒂埃》</span>
      </div>
    </div>
  );
}
