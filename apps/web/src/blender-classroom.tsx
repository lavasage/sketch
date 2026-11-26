import { useEffect, useState } from "react";
import type { Connection } from "./classroom/classroom-helpers";
import { PrepareTools } from "./classroom/prepare-tools";
import { CourseTopbarUnit } from "./course/topbar";
import "./sketch-paper.css";
import "./course/course-page.css";
import "./blender-classroom.css";

export function BlenderClassroom() {
  const [status, setStatus] = useState<Connection>();

  useEffect(() => {
    document.title = "准备工具 · 素描场景";
  }, []);

  return (
    <main className="blender-game blender-course">
      <CourseTopbarUnit />
      <div className="game-wrap game-main">
        <PrepareTools status={status} onStatus={setStatus} />
      </div>
    </main>
  );
}
