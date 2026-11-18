# @sketch/api

NestJS 本地切片入口，按 [OpenAPI v0.1](../../contracts/openapi.json) 提供 mock SSO 和场景 JSONB 创建、读取、保存。启动时在指定开发库准备 `scenes` 表，已有场景按快照版本读取。服务只监听 `127.0.0.1`，默认端口 `4000`。

先启动独立的本地 PostgreSQL 开发库，将连接字符串通过当前 shell 的 `DATABASE_URL` 传入，并设置 `SKETCH_ENABLE_MOCK_SSO=1`。可通过 `PORT` 覆盖端口。从仓库根目录运行：

```powershell
$env:SKETCH_ENABLE_MOCK_SSO = '1'
pnpm --filter @sketch/api dev
```

`POST /auth/sso` 接收 `{"mode":"mock"}`。启用时返回进程内随机 bearer token，映射到稳定的匿名学生夹具。服务重启后重新换取 token，作品所有者保持同一个夹具。生产环境禁用模拟身份。

`POST /scenes` 和 `PATCH /scenes/{id}` 接收 `{ scene }`。所有者凭 bearer token 访问，场景响应含 `{ id, scene }` 与强 ETag。保存时原样发送 `If-Match`，缺少为 428，过期为 412。浏览器开发入口可用 Vite 同源代理转发到此服务。

单独运行 PostgreSQL HTTP 集成测试时，先将独立测试库连接字符串设置为 `SKETCH_TEST_DATABASE_URL`（测试创建和清理测试记录），再运行：

```powershell
pnpm exec vitest run --configLoader runner services/api/src/api.integration.test.ts
```
