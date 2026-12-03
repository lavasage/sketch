import { useEffect, useState } from "react";
import { courseTitle } from "./course/course-data";
import type { Connection } from "./classroom/classroom-helpers";
import { PrepareTools } from "./classroom/prepare-tools";
import { CourseTopbarUnit } from "./course/topbar";

export function BlenderClassroom() {
  const [status, setStatus] = useState<Connection>();

  useEffect(() => {
    document.title = `准备工具 · ${courseTitle}`;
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
