import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Connector } from "./connector.ts";
import { StateStore } from "./store.ts";
import { HttpClient, cleanups, courseTemplateBytes, harness, nextId, openConnectedExercise, settle, snapshotFor, templateBytes, verificationPort } from "./connector.test-helpers.ts";
describe("断网可开课", () => {
  it("同一端口托管课程页，无需外网与 Vite", async () => {
    const test = await harness();
    const page = await fetch(`${test.base}/blender`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("课程");

    const root = await fetch(`${test.base}/`);
    expect(root.status).toBe(200);

    const assets = await fetch(`${test.base}/assets/missing.js`);
    expect(assets.status).toBe(404);
  });

  it("部署影子进格练习后用新版副本，同时保留旧练习和原请求的返回值", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const formerRequest = { requestId: nextId(), templateId: "light" };
    const former = await test.browser.call("POST", "/local-blender/v1/attempts", formerRequest);
    const formerId = former.body["attemptId"];
    expect(former.status).toBe(200);
    await test.connector.close();

    const templatesDir = join(test.dataDir, "..", "templates");
    const courseBytes = Buffer.from("影子进格专用模板");
    await writeFile(join(templatesDir, "light-01-shadow-tile.blend"), courseBytes);
    const updated = await Connector.open({
      dataDir: test.dataDir,
      webRoot: test.webRoot,
      templatesDir,
      hooks: { now: test.clock.now, newId: nextId },
    });
    cleanups.push(async () => {
      await updated.close();
    });

    const port = await updated.listen(verificationPort);
    const client = new HttpClient(`http://127.0.0.1:${port}`);
    await client.bootstrap();
    const retry = await client.call("POST", "/local-blender/v1/attempts", formerRequest);
    expect(retry.body["attemptId"]).toBe(formerId);
    const before = await client.call("GET", "/local-blender/v1/status");
    expect(before.body["attempt"]).toBeNull();
    const current = await client.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    expect(current.status).toBe(200);
    const currentId = current.body["attemptId"] as string;
    expect(currentId).not.toBe(formerId);
    expect(await readFile(join(test.dataDir, "student-cache", "attempts", currentId, "exercise.blend"))).toEqual(
      courseBytes,
    );
    const original = await client.call("GET", `/local-blender/v1/attempts/${formerId}`);
    expect(original.status).toBe(200);
    expect(
      await readFile(join(test.dataDir, "student-cache", "attempts", String(formerId), "exercise.blend")),
    ).toEqual(templateBytes);
  });

  it("发布画室版本后两关创建新的正式副本，旧练习可按 ID 读回", async () => {
    const test = await harness();
    const studio = "studio-01-walk-around";
    const shadow = "light-01-shadow-tile";
    const work = [
      { lessonId: studio, legacy: "unit-studio", room: "studio-room-walk-around" },
      { lessonId: shadow, legacy: shadow, room: "studio-room-shadow-tile" },
    ];
    await test.browser.bootstrap();
    const oldIds = new Map<string, string>();
    for (const { lessonId, legacy } of work) {
      await writeFile(join(test.templatesDir, `${legacy}.blend`), legacy);
      const response = await test.browser.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId,
      });
      expect(response.status).toBe(200);
      oldIds.set(lessonId, response.body["attemptId"] as string);
    }
    await test.connector.close();
    for (const { room } of work) await writeFile(join(test.templatesDir, `${room}.blend`), room);
    const updated = await Connector.open({
      dataDir: test.dataDir,
      webRoot: test.webRoot,
      templatesDir: test.templatesDir,
      hooks: { now: test.clock.now, newId: nextId },
    });
    cleanups.push(() => updated.close());
    const port = await updated.listen(verificationPort);
    const client = new HttpClient(`http://127.0.0.1:${port}`);
    await client.bootstrap();
    for (const { lessonId, room } of work) {
      const response = await client.call("POST", "/local-blender/v1/attempts", {
        requestId: nextId(),
        templateId: "light",
        lessonId,
      });
      expect(response.status).toBe(200);
      const newId = response.body["attemptId"] as string;
      const oldId = oldIds.get(lessonId);
      expect(newId).not.toBe(oldId);
      expect(await readFile(join(test.dataDir, "student-cache", "attempts", newId, "exercise.blend"), "utf8")).toBe(
        room,
      );
      expect((await client.call("GET", `/local-blender/v1/attempts/${oldId}`)).status).toBe(200);
      if (lessonId === shadow) {
        const legacyEntry = await client.call("POST", "/local-blender/v1/attempts", {
          requestId: nextId(),
          templateId: "light",
        });
        expect(legacyEntry.body["attemptId"]).toBe(newId);
      }
    }
  });

  it("两个窗口只有一个能重开当前练习，重试原请求不会创建第三份", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const other = new HttpClient(test.base);
    await other.bootstrap();
    const first = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    const restartFromAttemptId = first.body["attemptId"] as string;
    const left = { requestId: nextId(), templateId: "light", restartFromAttemptId };
    const right = { ...left, requestId: nextId() };
    const [a, b] = await Promise.all([
      test.browser.call("POST", "/local-blender/v1/attempts", left),
      other.call("POST", "/local-blender/v1/attempts", right),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const newId = (a.status === 200 ? a.body["attemptId"] : b.body["attemptId"]) as string;
    expect(newId).not.toBe(restartFromAttemptId);
    expect(await readFile(join(test.dataDir, "student-cache", "attempts", newId, "exercise.blend"))).toEqual(
      templateBytes,
    );
    const recovered = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    expect(recovered.body["attemptId"]).toBe(newId);
    const retry = a.status === 200 ? left : right;
    const repeated = await test.browser.call("POST", "/local-blender/v1/attempts", retry);
    expect(repeated.status).toBe(200);
    expect(repeated.body["attemptId"]).toBe(newId);
    const conflict = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: retry.requestId,
      templateId: "light",
    });
    expect(conflict.status).toBe(409);
  });

  it("按 lessonId 打开对应单元的副本，省略时仍走默认模板", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const templatesDir = join(test.dataDir, "..", "templates");
    const studioBytes = Buffer.from("走进画室副本");
    const howBigBytes = Buffer.from("构图·主体多大副本");
    const whereBytes = Buffer.from("构图·放在哪里副本");
    await writeFile(join(templatesDir, "unit-studio.blend"), studioBytes);
    await writeFile(join(templatesDir, "unit-composition-how-big.blend"), howBigBytes);
    await writeFile(join(templatesDir, "unit-composition-where.blend"), whereBytes);

    const studio = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "studio-01-walk-around",
    });
    expect(studio.status).toBe(200);
    expect(studio.body["unit"]).toBe("studio");
    expect(studio.body["lessonId"]).toBe("studio-01-walk-around");
    const studioId = studio.body["attemptId"] as string;
    expect(await readFile(join(test.dataDir, "student-cache", "attempts", studioId, "exercise.blend"))).toEqual(
      studioBytes,
    );

    // 三个单元各占一个模板槽，互相不顶掉。
    const composition = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-01-how-big",
    });
    expect(composition.body["unit"]).toBe("composition");
    expect(composition.body["attemptId"]).not.toBe(studioId);

    // 同一关卡再要一次拿到同一份，不重复建。
    const again = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "studio-01-walk-around",
    });
    expect(again.body["attemptId"]).toBe(studioId);

    // 按关卡查状态，拿到的是那一槽的练习。
    const status = await test.browser.call(
      "GET",
      "/local-blender/v1/status?lessonId=studio-01-walk-around",
    );
    const attempt = status.body["attempt"] as Record<string, unknown>;
    expect(attempt["attemptId"]).toBe(studioId);
    expect(attempt["unit"]).toBe("studio");

    // 不认的关卡直接拒，不拿别的单元的副本顶替。
    const unknown = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-99-nope",
    });
    expect(unknown.status).toBe(404);
    expect((unknown.body["error"] as Record<string, unknown>)["code"]).toBe("template_not_found");
  });

  it("两个构图关共用基础场景也各占一槽，重开不串关", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const templatesDir = join(test.dataDir, "..", "templates");
    const howBigBytes = Buffer.from("构图·主体多大副本");
    const whereBytes = Buffer.from("构图·放在哪里副本");
    await writeFile(join(templatesDir, "unit-composition-how-big.blend"), howBigBytes);
    await writeFile(join(templatesDir, "unit-composition-where.blend"), whereBytes);

    const first = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-01-how-big",
    });
    expect(first.status).toBe(200);
    expect(first.body["unit"]).toBe("composition");
    const firstId = String(first.body["attemptId"]);

    // 第二关拿到的是它自己的尝试与副本，不是第一关的。
    const second = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-02-where",
    });
    expect(second.status).toBe(200);
    const secondId = String(second.body["attemptId"]);
    expect(secondId).not.toBe(firstId);
    expect(second.body["lessonId"]).toBe("composition-02-where");
    expect(await readFile(join(test.dataDir, "student-cache", "attempts", secondId, "exercise.blend"))).toEqual(
      whereBytes,
    );
    expect(await readFile(join(test.dataDir, "student-cache", "attempts", firstId, "exercise.blend"))).toEqual(
      howBigBytes,
    );

    // 按关卡查状态各回各的，不会串。
    const firstStatus = await test.browser.call(
      "GET",
      "/local-blender/v1/status?lessonId=composition-01-how-big",
    );
    expect((firstStatus.body["attempt"] as Record<string, unknown>)["attemptId"]).toBe(firstId);
    const secondStatus = await test.browser.call(
      "GET",
      "/local-blender/v1/status?lessonId=composition-02-where",
    );
    expect((secondStatus.body["attempt"] as Record<string, unknown>)["attemptId"]).toBe(secondId);

    // 同一关再要一次还是同一份。
    const again = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-01-how-big",
    });
    expect(again.body["attemptId"]).toBe(firstId);

    // 重开第二关换新尝试，第一关保持不动。
    const restarted = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
      lessonId: "composition-02-where",
      restartFromAttemptId: secondId,
    });
    expect(restarted.status).toBe(200);
    const restartedId = String(restarted.body["attemptId"]);
    expect(restartedId).not.toBe(secondId);
    expect(await readFile(join(test.dataDir, "student-cache", "attempts", restartedId, "exercise.blend"))).toEqual(
      whereBytes,
    );
    const afterRestart = await test.browser.call(
      "GET",
      "/local-blender/v1/status?lessonId=composition-01-how-big",
    );
    expect((afterRestart.body["attempt"] as Record<string, unknown>)["attemptId"]).toBe(firstId);

    // 省略 lessonId 的明暗老入口仍走默认模板槽，不受两关影响。
    const legacy = await test.browser.call("POST", "/local-blender/v1/attempts", {
      requestId: nextId(),
      templateId: "light",
    });
    expect(legacy.status).toBe(200);
    expect(legacy.body["attemptId"]).not.toBe(firstId);
  });

  it("拒绝越出静态目录的路径", async () => {
    const test = await harness();
    const response = await fetch(`${test.base}/..%2f..%2fpackage.json`);
    expect(response.status).toBe(404);
  });
});

describe("作答记录 v0.3（P0-48）", () => {
  it("旧请求仍可按题目与单元读回，同题重答保留首答和时间", async () => {
    const test = await harness();
    await test.browser.bootstrap();

    const first = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light:look",
      choice: 1,
      answer: 2,
    });
    expect(first.status).toBe(200);
    expect(first.body["questionId"]).toBe("light:look");
    expect(first.body["unitId"]).toBe("light");
    expect(first.body["kind"]).toBe("look");
    expect(first.body["choice"]).toBe(1);
    expect(first.body["answer"]).toBe(2);
    // 对错由连接器按 choice === answer 算，不收网页报的 passed。
    expect(first.body["passed"]).toBe(false);

    // 同题重答返回第一次作答，包含原时间与对错。
    test.clock.advance(1_000);
    const second = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light:look",
      choice: 2,
      answer: 2,
    });
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);

    const list = await test.browser.call("GET", "/local-blender/v1/answers");
    expect(list.status).toBe(200);
    const items = list.body["answers"] as Record<string, unknown>[];
    expect(items).toHaveLength(1);
    expect(items[0]?.["choice"]).toBe(1);
    expect(items[0]?.["passed"]).toBe(false);

    // 按题目 ID 读回：换浏览器（清缓存）后仍能从那一条恢复。
    await test.browser.bootstrap();
    const single = await test.browser.call("GET", "/local-blender/v1/answers/light%3Alook");
    expect(single.status).toBe(200);
    expect(single.body["choice"]).toBe(1);
    expect(single.body["passed"]).toBe(false);

    // 换个单元再答一题，按 unitId 过滤只回那一个单元。
    const other = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "studio:look",
      choice: 0,
      answer: 0,
    });
    expect(other.status).toBe(200);
    expect(other.body["unitId"]).toBe("studio");

    const lightOnly = await test.browser.call("GET", "/local-blender/v1/answers?unitId=light");
    expect((lightOnly.body["answers"] as unknown[]).length).toBe(1);
    const studioOnly = await test.browser.call("GET", "/local-blender/v1/answers?unitId=studio");
    expect((studioOnly.body["answers"] as unknown[]).length).toBe(1);
  });

  it("并发预测保留一个首答，新图检验由连接器判定且重答不改", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const path = "/local-blender/v1/answers";
    const predict = { questionId: "studio:predict", kind: "predict" };
    const responses = await Promise.all(
      [1, 2].map((choice) => test.browser.call("POST", path, { ...predict, choice })),
    );
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(responses[0]?.body).toEqual(responses[1]?.body);
    expect(responses[0]?.body).not.toHaveProperty("passed");

    const transfer = { questionId: "studio:transfer", kind: "transfer", answer: 1 };
    const first = await test.browser.call("POST", path, { ...transfer, choice: 0 });
    const repeated = await test.browser.call("POST", path, { ...transfer, choice: 1 });
    expect(first.body["passed"]).toBe(false);
    expect(repeated.body).toEqual(first.body);
    const wrongUnit = await test.browser.call("POST", path, {
      ...transfer,
      unitId: "light",
      choice: 1,
    });
    expect(wrongUnit.status).toBe(400);
    const wrongKind = await test.browser.call("POST", path, {
      ...transfer,
      kind: "look",
      choice: 1,
    });
    expect(wrongKind.status).toBe(400);
  });

  it("反思保留各版，按题读最新版，重试不会重复存版", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const path = "/local-blender/v1/answers";
    const reflect = { questionId: "studio:reflect", kind: "reflect" };
    const first = await test.browser.call("POST", path, {
      ...reflect,
      text: " 第一版 ",
      selfCheck: [],
    });
    expect(first.body).toMatchObject({ kind: "reflect", text: "第一版", selfCheck: [] });
    expect(first.body).not.toHaveProperty("passed");
    test.clock.advance(1000);
    const second = await test.browser.call("POST", path, {
      ...reflect,
      text: "第二版",
      selfCheck: [2, 0, 2],
    });
    expect(second.body["selfCheck"]).toEqual([0, 2]);
    test.clock.advance(1000);
    const repeat = await test.browser.call("POST", path, {
      ...reflect,
      text: "第二版",
      selfCheck: [0, 2],
    });
    expect(repeat.body).toEqual(second.body);
    const question = `${path}/studio%3Areflect`;
    expect((await test.browser.call("GET", question)).body).toEqual(second.body);
    expect((await test.browser.call("GET", `${question}?history=true`)).body).toEqual({
      answers: [first.body, second.body],
    });
    const invalid = await test.browser.call("POST", path, {
      ...reflect,
      text: "字".repeat(201),
      selfCheck: [],
    });
    const badIndex = await test.browser.call("POST", path, {
      ...reflect,
      text: "第三版",
      selfCheck: [-1],
    });
    expect([invalid.status, badIndex.status]).toEqual([400, 400]);
    const state = JSON.parse(await readFile(join(test.dataDir, "state.json"), "utf8")) as {
      reflectionHistory: Record<string, unknown[]>;
    };
    expect(state.reflectionHistory[reflect.questionId]).toEqual([first.body]);
  });

  it("作答不合法就拒收：题目 ID 形状、选项越界、缺正确答案", async () => {
    const test = await harness();
    await test.browser.bootstrap();

    const badId = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light",
      choice: 0,
      answer: 0,
    });
    expect(badId.status).toBe(400);

    const outOfRange = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light:look",
      choice: 99,
      answer: 0,
    });
    expect(outOfRange.status).toBe(400);

    const missingAnswer = await test.browser.call("POST", "/local-blender/v1/answers", {
      questionId: "light:look",
      choice: 0,
    });
    expect(missingAnswer.status).toBe(400);

    // 被拒的请求不留残档。
    const list = await test.browser.call("GET", "/local-blender/v1/answers");
    expect((list.body["answers"] as unknown[]).length).toBe(0);
  });

  it("没有作答记录的题目回 404，老状态文件升级后仍有 answers 表", async () => {
    const test = await harness();
    await test.browser.bootstrap();
    const missing = await test.browser.call("GET", "/local-blender/v1/answers/light%3Alook");
    expect(missing.status).toBe(404);
    expect((missing.body["error"] as Record<string, unknown>)["code"]).toBe("answer_not_found");

    // 状态文件里没有 answers 字段（升级前写入的）也要能读能写。
    await test.connector.close();
    const statePath = join(test.dataDir, "state.json");
    const raw = JSON.parse(await readFile(statePath, "utf8")) as Record<string, unknown>;
    delete raw["answers"];
    await writeFile(statePath, JSON.stringify(raw), "utf8");
    const reopened = await Connector.open({
      dataDir: test.dataDir,
      webRoot: join(test.dataDir, "..", "web"),
      templatesDir: join(test.dataDir, "..", "templates"),
    });
    const port = await reopened.listen(verificationPort);
    const base = `http://127.0.0.1:${port}`;
    const browser = new HttpClient(base);
    await browser.bootstrap();
    const posted = await browser.call("POST", "/local-blender/v1/answers", {
      questionId: "composition:look",
      choice: 1,
      answer: 1,
    });
    expect(posted.status).toBe(200);
    expect(posted.body["passed"]).toBe(true);
    await reopened.close();
  });
});

