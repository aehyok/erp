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
        if (!req.url || !req.url.startsWith('/api')) {
          next();
          return;
        }
        api(req, res).catch(next);
      });
      server.httpServer?.once('close', () => db.close());
    },
  };
}
