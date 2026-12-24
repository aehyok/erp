import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_IDS } from '../src/domain/types.ts';
import { entityName } from '../src/domain/labels.ts';
import { stock, stockTotal } from '../src/domain/inbound.ts';
import { openDatabaseReadOnly } from './db';
import { WarehouseRepository } from './repository';

// 查看数据库内容（只读）：pnpm db:summary [数据库路径]

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const path = process.argv[2] ?? process.env.DB_PATH ?? resolve(ROOT, 'data', 'warehouse.db');

function open(): ReturnType<typeof openDatabaseReadOnly> {
  try {
    return openDatabaseReadOnly(path);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

const db = open();
const repo = new WarehouseRepository(db);

const state = repo.getState();
console.log(`数据库：${path}`);
console.log(`园区库存：${stockTotal(state)} 托`);
console.table(
  SITE_IDS.map((siteId) => {
    const site = state.sites[siteId];
    return {
      仓库: site.warehouse.name,
      库存: stock(site),
      叉车: `${site.forklift.code}（${site.forklift.status}）`,
      卡车: Object.values(site.trucks)
        .map((t) => `${t.code} ${t.status}`)
        .join('，'),
      入库单: Object.values(site.orders)
        .map((o) => `${o.id} ${o.status} ${o.receivedPalletIds.length}/${o.totalPallets}`)
        .join('，'),
    };
  }),
);
const counts = repo.counts();
console.log(`记录数：运行 ${counts.runs} 次，事件 ${counts.events} 条，库存流水 ${counts.ledger} 条`);

const runs = repo.listRuns(5);
if (runs.length > 0) {
  console.log('\n最近 5 次运行：');
  console.table(
    runs.map((r) => ({
      运行: r.id,
      状态: r.status,
      开始: r.startedAt,
      结束: r.endedAt ?? '—',
      模拟秒: r.simTimeMs / 1000,
      起始库存: r.stockStart,
      结束库存: r.stockEnd ?? '—',
      事件数: r.eventCount,
    })),
  );
  const latest = runs[0];
  console.log(`运行 ${latest.id} 的事件：`);
  console.table(
    repo.listEvents(latest.id, 50).map((e) => ({
      序号: e.seq,
      事件: e.eventId,
      类型: e.type,
      模拟秒: e.simTimeMs / 1000,
      仓库: e.siteId ? entityName(`warehouse-${e.siteId}`).slice(-3) : '—',
      生效: e.changed ? '是' : '否',
      说明: e.reason ?? '',
    })),
  );
  console.log(`运行 ${latest.id} 的库存流水：`);
  console.table(
    repo.listLedger(latest.id).map((l) => ({
      事件: l.eventId,
      模拟秒: l.simTimeMs / 1000,
      仓库: entityName(l.warehouseId as `warehouse-${(typeof SITE_IDS)[number]}`).slice(-3),
      入库单: l.orderId,
      托盘: l.palletId,
      变动前: l.stockBefore,
      变动后: l.stockAfter,
    })),
  );
}
db.close();
