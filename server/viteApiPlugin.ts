import type { Plugin } from 'vite';

// 开发服务器上的 /api 中间件：与生产服务使用同一套接口和仓储层。
// 数据库模块在开发服务器启动时才加载。

export function warehouseApi(): Plugin {
  return {
    name: 'warehouse-api',
    async configureServer(server) {
      const [{ openDatabase }, { WarehouseRepository }, { createApiHandler }] = await Promise.all([
        import('./db.ts'),
        import('./repository.ts'),
        import('./api.ts'),
      ]);
      const db = openDatabase(process.env.DB_PATH ?? 'data/warehouse.db');
      const api = createApiHandler(new WarehouseRepository(db));
      server.middlewares.use((req, res, next) => {
        // 不是 /api 下的请求时处理函数返回 false，交给 Vite 继续处理
        api(req, res).then((handled) => {
          if (!handled) next();
        }, next);
      });
      server.httpServer?.once('close', () => db.close());
    },
  };
}
