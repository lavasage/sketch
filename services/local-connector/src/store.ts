/**
 * 连接器的本机持久化。
 *
 * 一个 Windows 用户一份状态目录（默认 `%LOCALAPPDATA%\Sketch\课堂数据`）。
 * 写入串行、临时文件落盘后原子替换，替换后回读校验，避免崩溃留下半份状态。
 */

import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import type { CompositionCommand, IntentId } from "./composition.ts";
import {
  type AnswerBody,
  type AnnotationRegions,
  type FrameAnnotation,
  type AttemptState,
  type CompositionSource,
  type CommandState,
  type CommandType,
  type HomeworkTerm,
  type ProtocolErrorBody,
  type Snapshot,
  type ViewRecord,
  TEMPLATE_ID,
  TEMPLATE_VERSION,
} from "./protocol.ts";

export interface SessionRecord {
  createdAt: string;
  expiresAt: string;
}

export interface AttemptRecord {
  attemptId: string;
  /** 创建该练习的本机会话；恢复时返回的是当前会话，这里只留档。 */
  ownerSessionId: string;
  templateId: typeof TEMPLATE_ID;
  templateVersion: typeof TEMPLATE_VERSION;
  /** 课程关卡的内部标识，旧版记录可由当前练习槽与模板摘要确认。 */
  lessonId?: string;
  sharedComposition?: true;
  /** 创作副本实际承接的空间作业，在创建时固定。 */
  sourceHomeworkId?: string;
  compositionSource?: CompositionSource;
  /** 结构练习的起点：预置台面、构图作业，或上一关副本。预置不伪装成学生作品。 */
  practiceSource?: "preset" | "composition" | "previous-lesson";
  state: AttemptState;
  /** 个人副本的绝对路径，只在连接器与扩展之间流通。 */
  exercisePath: string;
  /** 模板内容摘要，用来证明副本来自哪一份模板。 */
  templateDigest: string;
  /** 保存提交时另存的制品路径；提交成功后即 submission 的文件。 */
  artifactPath: string | null;
  initialSnapshot: Snapshot | null;
  lastSnapshot: Snapshot | null;
  submissionId: string | null;
  problem: ProtocolErrorBody | null;
  commands: string[];
  /** 能力账本：这项操作在这份实练里用过几次、计了几步。v0.2 起写入。 */
  capabilityUsage: Record<string, CapabilityUsageRecord>;
  /** 已收下的能力事件 ID，用于重发去重。 */
  capabilityEventIds: string[];
  /** 网页回填：这份实练是否达成画面目标；未回填前为 null。 */
  achievedAt: string | null;
  /** 网页每次判分的结果留档，便于复盘「过了但没记上」这类问题。 */
  outcomes: AttemptOutcome[];
  /** 每次「检查」回传的视口图，与回执一一对应。v0.2 起写入。 */
  frames: FrameRecord[];
  /** 学生「拍一张」读回的观察位置，按回执 ID 去重。v0.2 起写入。 */
  views: ViewRecord[];
  createdAt: string;
  updatedAt: string;
  launchStartedAt: string | null;
}

export interface CapabilityUsageRecord {
  events: number;
  steps: number;
  firstAt: string;
  lastAt: string;
}

/** 一张从练习相机出的灰度视口图。文件留在本机 dataDir 的 frames/ 下。 */
export interface FrameRecord {
  /** 每张回传画面独立唯一的图片 ID（即使共用同一作业文件也绝不复用）。 */
  frameId?: string;
  /** 归属关卡 ID，防止共用同一作业文件或跨单元时串图。 */
  lessonId?: string;
  annotationRegions?: AnnotationRegions;
  commandId: string;
  filePath: string;
  width: number;
  height: number;
  bytes: number;
  /** 出图耗时（毫秒），用来盯 1 秒预算。 */
  captureMs: number;
  capturedAt: string;
  /** 实机截图的取图方式：区域截图／整窗裁切。老记录没有这一项。 */
  source?: string;
  /** ok：原图；fallback：退一级仍拿到原图。 */
  status?: string;
  render?: { until: string | null };
}

export interface AttemptOutcome {
  achieved: boolean;
  score: number | null;
  at: string;
}

/**
 * 一条归档作业（P0-37）：某一次「检查」的画面与成绩，独立留档。
 *
 * 与 `SubmissionRecord` 是两条线：旧提交走 `POST /attempts/{id}/submissions`，原样保留、
 * 不并入「我的作业」；作业只记「哪一次检查、多少分」。图片复制到 `homework/` 下，
 * **不参与检查图那 12 张的轮转**，学生重开练习后仍能打开。
 */
export interface HomeworkRecord {
  homeworkId: string;
  attemptId: string;
  /** 归到哪一关；列表按它跨 attemptId 汇总。 */
  lessonId: string;
  intentId?: IntentId;
  /** 这次检查的指令 ID，兼作「一次检查只归档一次」的去重键。 */
  commandId: string;
  /**
   * 操作卡 ID。构图和空间的单卡 ID 等于关卡 ID 时表示整题检查。
   * 旧的整关作业没有这个字段。
   */
  stepId?: string;
  annotation?: FrameAnnotation;
  creation?: {
    theme?: string;
    reflection?: string;
    files?: { render: string; project: string };
  };
  score: number;
  stars: number | null;
  passed: boolean;
  savedAt: string;
  /**
   * 判分项明细（P0-25）。没有明细的旧作业为 `null`：不补写、不推测，
   * 网页看到 `null` 就不生成知识证据。
   */
  terms: HomeworkTerm[] | null;
  /** 复制过来的作业图；合法缺图时为 null，成绩照留。 */
  imagePath: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  imageBytes: number | null;
  /** 此记录来自支持实机原图的回执，缺图时也不能退回渲染。 */
  originalOnly?: true;
  render?: FrameRecord["render"];
}

export type ReflectionRecord = Extract<AnswerBody, { kind: "reflect" }> & { answeredAt: string };

export type AnswerRecord = { answeredAt: string } & (
  | (Omit<Extract<AnswerBody, { answer: number }>, "kind"> & {
      // P0-25 存下的观察题还没有 kind。
      kind?: "look" | "transfer";
      passed: boolean;
    })
  | Extract<AnswerBody, { kind: "predict" | "reflect" }>
);

export interface CommandRecord {
  commandId: string;
  attemptId: string;
  /** 发起本次指令的关卡 ID（共用副本时用于把回传画面隔离到各自关卡）。 */
  lessonId?: string;
  stepId?: string;
  extensionSession?: string;
  type: CommandType;
  composition?: CompositionCommand;
  overlapIntent?: "apart" | "overlap" | "touch";
  lightIntent?: "window" | "desk-lamp" | "soft" | "strong";
  renderRequested?: true;
  /** 提交指令的解释文本；其余指令为 null。 */
  explanation: string | null;
  state: CommandState;
  queuedAt: string;
  dispatchedAt: string | null;
  leaseId: string | null;
  leaseExpiresAt: string | null;
  result: Record<string, unknown> | null;
  error: ProtocolErrorBody | null;
  submissionId: string | null;
}

export interface SubmissionRecord {
  submissionId: string;
  sessionId: string;
  attemptId: string;
  templateId: typeof TEMPLATE_ID;
  templateVersion: typeof TEMPLATE_VERSION;
  savedAt: string;
  explanation: string;
  initialSnapshot: Snapshot;
  finalSnapshot: Snapshot;
  artifactPath: string;
  artifactBytes: number;
}

export interface PairingCredentials {
  /** 只存 bearer 的 SHA-256，明文只在配对响应里出现一次。 */
  tokenHash: string;
  instanceId: string;
  blenderVersion: string;
  pairedAt: string;
  /**
   * 配对的**选定窗口**（第 9 节）：最后一次由学生动作定下的那扇 Blender 的会话 ID。
   * 指令只派给它，别的窗口的心跳不覆盖它的状态。老插件不发会话，这里为 null，
   * 连接器按旧协议单窗口解析。
   */
  targetSession: string | null;
  /** 选定窗口内存里实际加载的插件版本；老插件为 null。 */
  addonVersion: string | null;
  /**
   * 这次配对是「有会话」还是「老插件单窗口」。
   *
   * 老插件不报 `extensionSession`，永远选不出窗口；升级后的插件即使还没选窗口，
   * 也该显示「等待选窗口」而不是「插件版本未知」。两种都表现为 `targetSession === null`，
   * 只看这一个字段分不开，所以在配对时就记下来。
   */
  selectionMode: "session" | "legacy";
  /**
   * 「接入此窗口」换窗后仍然有效的旧凭据（第 9.3 节）。
   *
   * 换窗只换归属：原窗口不关闭、不覆盖未保存内容，它的轮询照常收 `superseded`，
   * 因此旧 bearer 继续可用。显式重配（`POST /pairing-codes`）才让它们一起失效。
   */
  retiredTokenHashes: string[];
  /**
   * 认得的 Blender 实例。
   *
   * 一次配对只记一个 `instanceId`，但同一台机器上可能有两个 Blender 安装（学生桌面
   * 一扇、QA 一扇），各有自己的实例标识；「接入此窗口」会带来新的实例标识，旧窗口
   * 仍在轮询。只认一个的话，换窗就等于把另一扇踢下线（401），候选列表也跟着消失。
   */
  trustedInstanceIds: string[];
}

export interface PendingPairing {
  code: string;
  expiresAt: string;
  failedAttempts: number;
}

/**
 * 显式启动发出的一次性授权（第 9.2 节）。
 *
 * 与 `pendingPairing` 分开：手动发码会撤销旧凭据并作废在途指令，是一次「重配」；
 * 显式启动只等新窗口带着这个码报到，不撤销还在用的旧窗口凭据。
 */
export interface PendingLaunch {
  code: string;
  expiresAt: string;
  startedAt: string;
  /** 和手动短码同口径地数错次数：一次性码也只能错几次。 */
  failedAttempts: number;
}

export interface ConnectorState {
  version: 1;
  sessions: Record<string, SessionRecord>;
  pairing: PairingCredentials | null;
  pendingPairing: PendingPairing | null;
  /** 显式启动留给子进程的一次性码；兑换成功即清空。第 9.2 节起写入。 */
  pendingLaunch: PendingLaunch | null;
  blenderPath: string | null;
  blenderVersion: string | null;
  attempts: Record<string, AttemptRecord>;
  /**
   * 当前练习槽 → 尝试 ID，旧的尝试与提交仍按 ID 留档。
   *
   * 键是「槽」而不是模板：同一条关卡用它自己的槽（`composition-01-how-big`），
   * 没给 `lessonId` 的老流程仍用模板文件名（v0.1 口径）。两个构图关因此各占一槽，
   * 不会互相顶掉。
   */
  attemptBySlot: Record<string, string>;
  commands: Record<string, CommandRecord>;
  submissions: Record<string, SubmissionRecord>;
  /** 归档作业，键是网页生成的 `homeworkId`；旧提交不并入这里。v0.2 第 7 节起写入。 */
  homework: Record<string, HomeworkRecord>;
  /** 「看」的作答，键是 `questionId`；同一题重答覆盖，不堆历史。P0-25 起写入。 */
  answers: Record<string, AnswerRecord>;
  /** 每题保留被替换的反思，最新版仍在 answers。 */
  reflectionHistory?: Record<string, ReflectionRecord[]>;
  /** A retry may arrive after the original reset was saved and the response was lost. */
  completedProgressResets?: Record<string, {
    attempts: number;
    homework: number;
    answers: number;
    submissions: number;
  }>;
  /** 记录了指令但制品未确认的提交，重启后不得作为已提交列出。 */
  quarantined: { commandId: string; artifactPath: string | null; notedAt: string }[];
  /** requestId 去重：同 ID 同参数复用，同 ID 不同参数报 409。 */
  requestIds: Record<
    string,
    {
      templateId: string;
      attemptId: string;
      restartFromAttemptId?: string;
      /** 建这份练习时用的关卡 ID；同一 requestId 换了关卡要报 409。 */
      lessonId?: string;
    }
  >;
}

export function emptyState(): ConnectorState {
  return {
    version: 1,
    sessions: {},
    pairing: null,
    pendingPairing: null,
    pendingLaunch: null,
    blenderPath: null,
    blenderVersion: null,
    attempts: {},
    attemptBySlot: {},
    commands: {},
    submissions: {},
    homework: {},
    answers: {},
    quarantined: [],
    requestIds: {},
  };
}

const stateFileName = "state.json";
const lockFileName = "connector.lock";
const stateHeader = Buffer.from('{\n  "version": 1,');
type VerifyLevel = "full" | "fast";

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * 状态目录：同一目录只能有一个连接器在写，否则同一练习会出现两份副本。
 * 端口独占是第一道锁，这个锁文件负责在端口被改动时仍然拦住第二个写者。
 */
export async function acquireDataDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  const lockPath = join(dir, lockFileName);
  const existing = await readFile(lockPath, "utf8").catch(() => null);
  if (existing !== null) {
    const pid = Number(existing.trim());
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && isAlive(pid)) {
      throw new Error(`状态目录已被连接器进程 ${pid} 占用：${dir}`);
    }
    await rm(lockPath, { force: true });
  }
  await writeFile(lockPath, `${process.pid}\n`, "utf8");
}

/**
 * 补齐 v0.1 时代写下的记录字段。
 *
 * 老状态文件没有能力账本字段，直接读会得到 undefined，账本与判分会当场炸；
 * 这里统一补默认值，保证升级连接器不用清数据目录。
 */
export function normalizeState(state: ConnectorState): ConnectorState {
  // v0.2 之前把「槽」写成 `attemptByTemplate`：搬过来再删掉旧字段，
  // 已在做的练习升级后仍是当前练习。
  const legacy = state as ConnectorState & { attemptByTemplate?: Record<string, string> };
  if (!state.attemptBySlot) state.attemptBySlot = legacy.attemptByTemplate ?? {};
  delete legacy.attemptByTemplate;
  if (!state.homework) state.homework = {};
  if (!state.answers) state.answers = {};
  if (state.pendingLaunch === undefined) state.pendingLaunch = null;
  // 第 8 节之前写下的配对没有目标会话与插件版本：按老插件处理，单窗口照常上课。
  if (state.pairing) {
    if (state.pairing.targetSession === undefined) state.pairing.targetSession = null;
    if (state.pairing.addonVersion === undefined) state.pairing.addonVersion = null;
    // 第 9 节之前没有这个标记：老状态只可能来自不发会话的插件（新插件一定带目标）。
    if (state.pairing.selectionMode === undefined) {
      state.pairing.selectionMode = state.pairing.targetSession === null ? "legacy" : "session";
    }
    if (state.pairing.retiredTokenHashes === undefined) state.pairing.retiredTokenHashes = [];
    if (state.pairing.trustedInstanceIds === undefined) {
      state.pairing.trustedInstanceIds = [state.pairing.instanceId];
    }
  }
  for (const attempt of Object.values(state.attempts ?? {})) {
    if (!attempt.capabilityUsage) attempt.capabilityUsage = {};
    if (!attempt.capabilityEventIds) attempt.capabilityEventIds = [];
    if (attempt.achievedAt === undefined) attempt.achievedAt = null;
    if (!attempt.outcomes) attempt.outcomes = [];
    if (!attempt.frames) attempt.frames = [];
    if (!attempt.views) attempt.views = [];
  }
  return state;
}

export class StateStore {
  readonly dir: string;
  readonly file: string;
  private current: ConnectorState;
  private chain: Promise<void> = Promise.resolve();

  private constructor(dir: string, current: ConnectorState) {
    this.dir = dir;
    this.file = join(dir, stateFileName);
    this.current = current;
  }

  static async open(dir: string): Promise<StateStore> {
    await acquireDataDir(dir);
    const file = join(dir, stateFileName);
    const raw = await readFile(file, "utf8").catch(() => null);
    if (raw === null) return new StateStore(dir, emptyState());
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(`状态文件不是合法 JSON，拒绝启动：${file}`);
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      (parsed as { version?: unknown }).version !== 1
    ) {
      throw new Error(`状态文件版本不受支持，拒绝启动：${file}`);
    }
    return new StateStore(dir, normalizeState(parsed as ConnectorState));
  }

  read(): ConnectorState {
    return this.current;
  }

  /** 串行修改并落盘。重置先在副本里写入成功，再让并行读请求看见新状态。 */
  async mutate<T>(
    change: (state: ConnectorState) => T,
    options: { publishAfterWrite?: boolean; verify?: VerifyLevel } = {},
  ): Promise<T> {
    const run = this.chain.then(async () => {
      const before = options.publishAfterWrite ? this.current : structuredClone(this.current);
      const target = options.publishAfterWrite ? structuredClone(before) : this.current;
      try {
        const result = change(target);
        await this.persist(target, before, options.verify ?? "fast");
        if (options.publishAfterWrite) this.current = target;
        return result;
      } catch (error) {
        if (!options.publishAfterWrite) this.current = before;
        throw error;
      }
    });
    this.chain = run.then(() => undefined, () => undefined);
    return run;
  }

  private async replace(content: string): Promise<void> {
    const temporary = `${this.file}.tmp`;
    await writeFile(temporary, content, "utf8");
    await rename(temporary, this.file);
  }

  private async persist(state: ConnectorState, before: ConnectorState, verify: VerifyLevel): Promise<void> {
    // 旧档的键顺序可能不同。写出固定的版本头供快速回读。
    const content = JSON.stringify(Object.assign({ version: 1 }, state), null, 2);
    await this.replace(content);
    try {
      if (verify === "full") {
        const saved = await readFile(this.file, "utf8");
        const parsed = JSON.parse(saved) as Record<string, unknown> | null;
        if (
          parsed?.["version"] !== 1 ||
          !["sessions", "attempts", "commands", "submissions", "homework", "attemptBySlot", "requestIds", "answers"].every((key) => {
            const record = parsed[key];
            return typeof record === "object" && record !== null && !Array.isArray(record);
          }) ||
          !Array.isArray(parsed["quarantined"]) ||
          saved !== content
        ) {
          throw new Error("内容、版本或关键结构不一致。");
        }
      } else {
        const file = await open(this.file, "r");
        try {
          const info = await file.stat();
          const head = Buffer.alloc(stateHeader.length);
          if (
            !info.isFile() ||
            info.size !== Buffer.byteLength(content) ||
            (await file.read(head, 0, head.length, 0)).bytesRead !== head.length ||
            !head.equals(stateHeader)
          ) {
            throw new Error("文件长度或版本头不一致。");
          }
        } finally {
          await file.close();
        }
      }
    } catch (error) {
      let cause = error;
      try {
        await this.replace(JSON.stringify(before, null, 2));
      } catch (restoreError) {
        cause = new AggregateError([error, restoreError], "状态文件恢复失败。");
      }
      throw new Error(`状态文件回读校验失败：${this.file}`, { cause });
    }
  }

  /** 释放锁文件；仅在本进程正常退出时调用。 */
  async release(): Promise<void> {
    await this.chain.catch(() => undefined);
    await rm(join(this.dir, lockFileName), { force: true });
  }
}
