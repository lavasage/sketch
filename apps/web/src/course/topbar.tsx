import { courseTitle } from "./course-data";

const topbarRoot = "/blender-lessons/topbar";

/**
 * 顶栏图标入口：设计预览的画架+立方体＝回工作室，视口+红插头＝准备 Blender。
 * 视觉图形 28px，点击区至少 44×44px；读屏名固定，hover 与键盘 focus 都出提示。
 * 链接沿用现有 #/ 与 #prepare，不做新的路由。
 */
function StudioLink() {
  return (
    <a
      className="topbar-icon-link topbar-studio"
      href="#/"
      aria-label="返回素描工作室"
      data-tip="返回素描工作室"
    >
      <span className="topbar-back-arrow" aria-hidden="true">
        ←
      </span>
      <img src={`${topbarRoot}/studio.png`} alt="" aria-hidden="true" width={28} height={28} />
    </a>
  );
}

function SetupLink() {
  return (
    <a
      className="topbar-icon-link topbar-setup"
      href="#prepare"
      aria-label="准备 Blender"
      data-tip="准备 Blender"
    >
      <img src={`${topbarRoot}/setup.png`} alt="" aria-hidden="true" width={28} height={28} />
    </a>
  );
}

/** 首页：标题留在原位，右侧只放准备入口（首页本身就是工作室，无需回工作室）。 */
export function CourseTopbarHome() {
  return (
    <header className="course-header">
      <span className="course-brand">{courseTitle}</span>
      <nav aria-label="课程导航">
        <SetupLink />
      </nav>
    </header>
  );
}

/** 课堂：左箭头+画架共用一个回工作室链接，视口+插头共用准备入口，分列两端。 */
export function CourseTopbarUnit() {
  return (
    <header className="course-header">
      <nav aria-label="课程导航" className="course-header-links">
        <StudioLink />
        <SetupLink />
      </nav>
    </header>
  );
}
