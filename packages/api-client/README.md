# @sketch/api-client

从 [OpenAPI](../../contracts/openapi.json) 生成 HTTP 类型，提供 Phase 0 mock SSO 和场景请求辅助。场景快照以共享场景契约解析。

```ts
import { createApiClient } from "@sketch/api-client";

const api = createApiClient({ baseUrl: "/api" });
const { accessToken } = await api.exchangeSso();
const { id, scene, etag } = await api.getScene(accessToken, sceneId);
const saved = await api.saveScene(accessToken, id, etag, scene);
```

默认 baseUrl 为空，适合路径同源调用。可传入自定义 `fetch` 供测试或非浏览器调用。HTTP 失败抛出包含 `status`、`code` 的 `ApiError`。保存成功后使用返回的最新 ETag。

契约改动获批后，从仓库根目录运行 `pnpm --filter @sketch/api-client generate`。使用 `pnpm --filter @sketch/api-client generate:check` 验证生成物。
