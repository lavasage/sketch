// Generated from contracts/openapi.json. Do not edit.
export interface paths {
  "/auth/sso": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /**
     * 换取会话
     * @description 仅在本地开发模式开放 mock 换会话，映射到服务端固定的匿名学生夹具。正式宿主的 JWT/OIDC 握手为预留。
     */
    post: operations["exchangeSso"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/courses/{id}/stages": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 查询课程阶段 */
    get: operations["listStages"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/tasks/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 查询任务、规则和模板 */
    get: operations["getTask"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/scenes": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 新建场景 */
    post: operations["createScene"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/scenes/{id}": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /**
     * 读取场景并恢复
     * @description 仅允许场景所有者读取。编辑器从页面 URL 获取场景 ID 并恢复服务端快照。教师同班只读为预留。
     */
    get: operations["getScene"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    /**
     * 保存场景
     * @description 校验所有者权限后原子比对强 ETag 并写入快照。响应返回新 ETag；缺少 If-Match 返回 428，修订过期返回 412。
     */
    patch: operations["saveScene"];
    trace?: never;
  };
  "/scenes/{id}/versions": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 创建快照 */
    post: operations["createVersion"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/submissions": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 提交并复核规则 */
    post: operations["submitTask"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/works": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 查询作品墙 */
    get: operations["listWorks"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/works/{id}/comments": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 添加评论 */
    post: operations["createComment"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/sessions/{id}/votes": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 投票 */
    post: operations["castVote"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/classes/{id}/progress": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    /** 查询班级进度 */
    get: operations["getProgress"];
    put?: never;
    post?: never;
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/uploads/presign": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 申请上传地址 */
    post: operations["presignUpload"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/ai/report-draft": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 生成汇报草稿 */
    post: operations["draftReport"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/exports/pptx": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 生成汇报 PPT */
    post: operations["exportPptx"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
  "/render/video": {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    get?: never;
    put?: never;
    /** 创建视频渲染任务 */
    post: operations["queueVideo"];
    delete?: never;
    options?: never;
    head?: never;
    patch?: never;
    trace?: never;
  };
}
export type webhooks = Record<string, never>;
export interface components {
  schemas: {
    Scene: components["schemas"]["scene.schema"];
    SceneWrite: {
      scene: components["schemas"]["scene.schema"];
    };
    SceneRecord: {
      id: string;
      scene: components["schemas"]["scene.schema"];
    };
    Error: {
      code: string;
      message: string;
      requestId?: string;
    };
    SnapshotRequest: {
      label?: string;
    };
    Snapshot: {
      versionId: string;
    };
    SubmissionRequest: {
      taskId: string;
      sceneId: string;
    };
    Submission: {
      submissionId: string;
    };
    CommentRequest: {
      body: string;
      tag?: string;
    };
    Comment: {
      commentId: string;
    };
    VoteRequest: {
      workId: string;
    };
    Vote: {
      voteId: string;
    };
    RenderJob: {
      jobId: string;
    };
    /** @description 本地开发请求。正式宿主请求格式为预留。 */
    SsoRequest: {
      /** @constant */
      mode: "mock";
    };
    /** @description 本地开发会话。后续请求使用 Authorization: Bearer <accessToken>。 */
    SsoSession: {
      accessToken: string;
      /** @constant */
      tokenType: "Bearer";
    };
    /** @description TODO(CONFIRM) 查询课程阶段响应的实际字段和约束待审阅。 */
    Stages: Record<string, never>;
    /** @description TODO(CONFIRM) 查询任务、规则和模板响应的实际字段和约束待审阅。 */
    Task: Record<string, never>;
    /** @description TODO(CONFIRM) 查询作品墙响应的实际字段和约束待审阅。 */
    Works: Record<string, never>;
    /** @description TODO(CONFIRM) 查询班级进度响应的实际字段和约束待审阅。 */
    Progress: Record<string, never>;
    /** @description TODO(CONFIRM) 申请上传地址请求的实际字段和约束待审阅。 */
    UploadRequest: Record<string, never>;
    /** @description TODO(CONFIRM) 申请上传地址响应的实际字段和约束待审阅。 */
    UploadGrant: Record<string, never>;
    /** @description TODO(CONFIRM) 生成汇报草稿请求的实际字段和约束待审阅。 */
    ReportRequest: Record<string, never>;
    /** @description TODO(CONFIRM) 生成汇报草稿响应的实际字段和约束待审阅。 */
    ReportDraft: Record<string, never>;
    /** @description TODO(CONFIRM) 生成汇报 PPT请求的实际字段和约束待审阅。 */
    PresentationRequest: Record<string, never>;
    /** @description TODO(CONFIRM) 生成汇报 PPT响应的实际字段和约束待审阅。 */
    Presentation: Record<string, never>;
    /** @description TODO(CONFIRM) 创建视频渲染任务请求的实际字段和约束待审阅。 */
    VideoRequest: Record<string, never>;
    "scene.schema": {
      /** @constant */
      schemaVersion: 1;
      meta: {
        title: string;
        theme?: {
          /** @enum {string} */
          type: "adjective" | "verb" | "zodiac" | "mood" | "time" | "custom";
          value: string;
        };
      };
      objects: {
        [key: string]:
          | {
              id: string;
              name: string;
              parent?: string;
              transform: {
                position: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ];
                rotation: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ];
                scale: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ];
              };
              materialId?: string;
              visible: boolean;
              locked: boolean;
              /** @constant */
              kind: "primitive";
              primitive: {
                /** @enum {string} */
                type:
                  | "box"
                  | "sphere"
                  | "cylinder"
                  | "cone"
                  | "pyramid"
                  | "torus"
                  | "capsule"
                  | "hemisphere"
                  | "wedge"
                  | "plane";
                params: {
                  [key: string]: number;
                };
              };
            }
          | {
              id: string;
              name: string;
              parent?: string;
              transform: {
                position: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ];
                rotation: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ];
                scale: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ];
              };
              materialId?: string;
              visible: boolean;
              locked: boolean;
              /** @constant */
              kind: "group";
            }
          | {
              id: string;
              name: string;
              parent?: string;
              transform: {
                position: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ];
                rotation: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ];
                scale: [
                  [number, number, number],
                  [number, number, number],
                  [number, number, number],
                ];
              };
              materialId?: string;
              visible: boolean;
              locked: boolean;
              /** @constant */
              kind: "imported";
            };
      };
      rootOrder: string[];
      lights: {
        [key: string]: {
          id: string;
          name: string;
          /** @enum {string} */
          type: "directional" | "point" | "spot" | "area";
          /** @enum {string} */
          role?: "key" | "fill" | "rim";
          intensity: number;
          temperatureKelvin: number;
          position: [[number, number, number], [number, number, number], [number, number, number]];
          azimuthDegrees?: number;
          elevationDegrees?: number;
          castShadow: boolean;
        };
      };
      materials: {
        [key: string]:
          | {
              id: string;
              name: string;
              /** @constant */
              mode: "mono";
              color: string;
              valueStep: number;
            }
          | {
              id: string;
              name: string;
              /** @constant */
              mode: "full";
              baseColor: string;
              roughness: number;
              metalness: number;
              emissive: string;
              opacity: number;
              textureAssetId?: string;
            };
      };
      cameras: {
        landscape: {
          bookmarks: {
            position: [
              [number, number, number],
              [number, number, number],
              [number, number, number],
            ];
            target: [[number, number, number], [number, number, number], [number, number, number]];
            focalLengthMm: number;
            id: string;
            name: string;
          }[];
          activeCameraId?: string;
        };
        portrait: {
          bookmarks: {
            position: [
              [number, number, number],
              [number, number, number],
              [number, number, number],
            ];
            target: [[number, number, number], [number, number, number], [number, number, number]];
            focalLengthMm: number;
            id: string;
            name: string;
          }[];
          activeCameraId?: string;
        };
      };
      environment: {
        bg:
          | {
              /** @constant */
              kind: "solid";
              color: string;
            }
          | {
              /** @constant */
              kind: "gradient";
              topColor: string;
              bottomColor: string;
            };
        hdri?: string;
        fog?: {
          color: string;
          density: number;
        };
        ground: {
          enabled: boolean;
        };
      };
      renderSettings: {
        /** @enum {string} */
        mode: "mono" | "full";
        /** @enum {string} */
        shadow: "soft" | "hard";
        exposure: number;
      };
      animation?: {
        [key: string]: unknown;
      };
    };
  };
  responses: {
    /** @description INVALID_REQUEST */
    E400: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "INVALID_REQUEST";
        };
      };
    };
    /** @description UNAUTHENTICATED */
    E401: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "UNAUTHENTICATED";
        };
      };
    };
    /** @description FORBIDDEN */
    E403: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "FORBIDDEN";
        };
      };
    };
    /** @description NOT_FOUND */
    E404: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "NOT_FOUND";
        };
      };
    };
    /** @description CONFLICT */
    E409: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "CONFLICT";
        };
      };
    };
    /** @description REVISION_MISMATCH */
    E412: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "REVISION_MISMATCH";
        };
      };
    };
    /** @description VALIDATION_FAILED */
    E422: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "VALIDATION_FAILED";
        };
      };
    };
    /** @description REVISION_REQUIRED */
    E428: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "REVISION_REQUIRED";
        };
      };
    };
    /** @description RATE_LIMITED */
    E429: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "RATE_LIMITED";
        };
      };
    };
    /** @description INTERNAL_ERROR */
    E500: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "INTERNAL_ERROR";
        };
      };
    };
    /** @description SERVICE_UNAVAILABLE */
    E503: {
      headers: {
        [name: string]: unknown;
      };
      content: {
        "application/json": components["schemas"]["Error"] & {
          /** @constant */
          code?: "SERVICE_UNAVAILABLE";
        };
      };
    };
  };
  parameters: never;
  requestBodies: never;
  headers: {
    /** @description 强 ETag，用于 If-Match 比对。与 schemaVersion 分离。 */
    SceneRevision: string;
  };
  pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
  exchangeSso: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["SsoRequest"];
      };
    };
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["SsoSession"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      429: components["responses"]["E429"];
      500: components["responses"]["E500"];
      503: components["responses"]["E503"];
    };
  };
  listStages: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["Stages"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      500: components["responses"]["E500"];
    };
  };
  getTask: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["Task"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      500: components["responses"]["E500"];
    };
  };
  createScene: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["SceneWrite"];
      };
    };
    responses: {
      /** @description 成功 */
      201: {
        headers: {
          ETag: components["headers"]["SceneRevision"];
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["SceneRecord"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      422: components["responses"]["E422"];
      500: components["responses"]["E500"];
    };
  };
  getScene: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          ETag: components["headers"]["SceneRevision"];
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["SceneRecord"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      500: components["responses"]["E500"];
    };
  };
  saveScene: {
    parameters: {
      query?: never;
      header: {
        "If-Match": string;
      };
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["SceneWrite"];
      };
    };
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          ETag: components["headers"]["SceneRevision"];
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["SceneRecord"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      412: components["responses"]["E412"];
      422: components["responses"]["E422"];
      428: components["responses"]["E428"];
      500: components["responses"]["E500"];
    };
  };
  createVersion: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["SnapshotRequest"];
      };
    };
    responses: {
      /** @description 成功 */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["Snapshot"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      422: components["responses"]["E422"];
      500: components["responses"]["E500"];
    };
  };
  submitTask: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["SubmissionRequest"];
      };
    };
    responses: {
      /** @description 成功 */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["Submission"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      409: components["responses"]["E409"];
      422: components["responses"]["E422"];
      500: components["responses"]["E500"];
    };
  };
  listWorks: {
    parameters: {
      query?: {
        theme?: string;
        class?: string;
        stage?: string;
      };
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["Works"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      500: components["responses"]["E500"];
    };
  };
  createComment: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["CommentRequest"];
      };
    };
    responses: {
      /** @description 成功 */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["Comment"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      422: components["responses"]["E422"];
      429: components["responses"]["E429"];
      500: components["responses"]["E500"];
    };
  };
  castVote: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["VoteRequest"];
      };
    };
    responses: {
      /** @description 成功 */
      201: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["Vote"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      409: components["responses"]["E409"];
      422: components["responses"]["E422"];
      500: components["responses"]["E500"];
    };
  };
  getProgress: {
    parameters: {
      query?: never;
      header?: never;
      path: {
        id: string;
      };
      cookie?: never;
    };
    requestBody?: never;
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["Progress"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      500: components["responses"]["E500"];
    };
  };
  presignUpload: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["UploadRequest"];
      };
    };
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["UploadGrant"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      422: components["responses"]["E422"];
      429: components["responses"]["E429"];
      500: components["responses"]["E500"];
      503: components["responses"]["E503"];
    };
  };
  draftReport: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["ReportRequest"];
      };
    };
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["ReportDraft"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      422: components["responses"]["E422"];
      429: components["responses"]["E429"];
      500: components["responses"]["E500"];
      503: components["responses"]["E503"];
    };
  };
  exportPptx: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["PresentationRequest"];
      };
    };
    responses: {
      /** @description 成功 */
      200: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["Presentation"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      422: components["responses"]["E422"];
      500: components["responses"]["E500"];
      503: components["responses"]["E503"];
    };
  };
  queueVideo: {
    parameters: {
      query?: never;
      header?: never;
      path?: never;
      cookie?: never;
    };
    requestBody: {
      content: {
        "application/json": components["schemas"]["VideoRequest"];
      };
    };
    responses: {
      /** @description 成功 */
      202: {
        headers: {
          [name: string]: unknown;
        };
        content: {
          "application/json": components["schemas"]["RenderJob"];
        };
      };
      400: components["responses"]["E400"];
      401: components["responses"]["E401"];
      403: components["responses"]["E403"];
      404: components["responses"]["E404"];
      422: components["responses"]["E422"];
      429: components["responses"]["E429"];
      500: components["responses"]["E500"];
      503: components["responses"]["E503"];
    };
  };
}
