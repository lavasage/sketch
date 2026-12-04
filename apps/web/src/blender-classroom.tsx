import { useEffect } from "react";
import { courseTitle } from "./course/course-data";
import { PrepareTools } from "./classroom/prepare-tools";
import { CourseTopbarUnit, useBlenderConnection } from "./course/topbar";

export function BlenderClassroom() {
  const connection = useBlenderConnection();

  useEffect(() => {
    document.title = `准备工具 · ${courseTitle}`;
  }, []);

  return (
    <main className="blender-game blender-course">
      <CourseTopbarUnit />
      <div className="game-wrap game-main">
        <PrepareTools status={connection.status} checkingStatus={connection.state === "checking"} />
      </div>
    </main>
  );
}
