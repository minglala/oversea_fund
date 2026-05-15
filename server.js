import express from 'express';
import { readFile, writeFile } from 'fs/promises';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import multer from 'multer';
import { searchFund, getHoldings } from './services/eastmoney.js';
import {
  getMultipleQuotes,
  calcFundEstimate,
  getIndexData,
  clearCache,
  getFundBenchmark,
} from './services/market.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const FUNDS_PATH = join(__dirname, 'data', 'funds.json');

// Middleware
app.use(express.json());
app.use(express.static(join(__dirname, 'public')));

// Multer for file uploads (in-memory)
const upload = multer({ storage: multer.memoryStorage() });

// ─── Helper: read/write funds ────────────────────────────────────────────
async function readFunds() {
  const raw = await readFile(FUNDS_PATH, 'utf-8');
  return JSON.parse(raw);
}

async function writeFunds(funds) {
  await writeFile(FUNDS_PATH, JSON.stringify(funds, null, 2), 'utf-8');
}

// ─── GET /api/funds ─ List all funds with real-time estimates ────────────
app.get('/api/funds', async (req, res) => {
  try {
    const funds = await readFunds();

    // Collect all unique tickers across all funds
    const allTickers = new Set();
    funds.forEach(f => {
      f.holdings.forEach(h => allTickers.add(h.ticker));
      allTickers.add(getFundBenchmark(f));
    });

    // Fetch all quotes in batch
    const quotes = await getMultipleQuotes([...allTickers]);

    // Calculate estimates
    const result = funds.map(fund => {
      const estimate = calcFundEstimate(fund, quotes);
      // Build holdings detail with current prices
      const holdingsDetail = fund.holdings.map(h => ({
        ...h,
        currentChange: quotes[h.ticker]?.changePercent || 0,
        price: quotes[h.ticker]?.price || 0,
      }));

      return {
        ...fund,
        estimate,
        holdings: holdingsDetail,
      };
    });

    // Sort by estimate descending
    result.sort((a, b) => b.estimate - a.estimate);

    const now = new Date();
    res.json({
      success: true,
      observeDate: now.toISOString().split('T')[0],
      generateTime: now.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }),
      data: result,
    });
  } catch (error) {
    console.error('Error fetching funds:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── POST /api/funds ─ Add a new fund ───────────────────────────────────
app.post('/api/funds', async (req, res) => {
  try {
    const funds = await readFunds();
    const newFund = {
      id: funds.length > 0 ? Math.max(...funds.map(f => f.id)) + 1 : 1,
      name: req.body.name || '新基金',
      holdings: req.body.holdings || [],
      purchaseInfo: req.body.purchaseInfo || '未知',
    };
    funds.push(newFund);
    await writeFunds(funds);
    res.json({ success: true, data: newFund });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── PUT /api/funds/:id ─ Update a fund ─────────────────────────────────
app.put('/api/funds/:id', async (req, res) => {
  try {
    const funds = await readFunds();
    const id = parseInt(req.params.id);
    const idx = funds.findIndex(f => f.id === id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: '基金不存在' });
    }
    funds[idx] = { ...funds[idx], ...req.body, id };
    await writeFunds(funds);
    res.json({ success: true, data: funds[idx] });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── DELETE /api/funds/:id ─ Delete a fund ──────────────────────────────
app.delete('/api/funds/:id', async (req, res) => {
  try {
    let funds = await readFunds();
    const id = parseInt(req.params.id);
    const before = funds.length;
    funds = funds.filter(f => f.id !== id);
    if (funds.length === before) {
      return res.status(404).json({ success: false, error: '基金不存在' });
    }
    await writeFunds(funds);
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── POST /api/funds/import ─ Import funds from CSV/JSON ────────────────
app.post('/api/funds/import', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: '请上传文件' });
    }

    const content = req.file.buffer.toString('utf-8');
    let importedFunds;

    if (req.file.originalname.endsWith('.json')) {
      importedFunds = JSON.parse(content);
    } else if (req.file.originalname.endsWith('.csv')) {
      importedFunds = parseCSV(content);
    } else {
      return res.status(400).json({ success: false, error: '仅支持 JSON 或 CSV 格式' });
    }

    if (!Array.isArray(importedFunds)) {
      return res.status(400).json({ success: false, error: '数据格式错误' });
    }

    const funds = await readFunds();
    let maxId = funds.length > 0 ? Math.max(...funds.map(f => f.id)) : 0;

    const newFunds = importedFunds.map(f => ({
      id: ++maxId,
      name: f.name || '未命名基金',
      holdings: Array.isArray(f.holdings) ? f.holdings : [],
      purchaseInfo: f.purchaseInfo || '未知',
    }));

    funds.push(...newFunds);
    await writeFunds(funds);
    res.json({ success: true, imported: newFunds.length, data: newFunds });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── POST /api/funds/update-holdings ─ Auto update from EastMoney ───────
app.post('/api/funds/update-holdings', async (req, res) => {
  try {
    const funds = await readFunds();
    let updatedCount = 0;

    // Process sequentially to be nice to the API
    for (let i = 0; i < funds.length; i++) {
      const fund = funds[i];
      // Search by current name (it might be truncated)
      const match = await searchFund(fund.name);
      if (match && match.code) {
        const holdings = await getHoldings(match.code);
        if (holdings && holdings.length > 0) {
          funds[i].name = match.name; // update to full official name
          funds[i].holdings = holdings; // update to latest holdings
          updatedCount++;
        }
      }
      // Small delay
      await new Promise(r => setTimeout(r, 200));
    }

    if (updatedCount > 0) {
      await writeFunds(funds);
    }
    
    res.json({ success: true, updatedCount });
  } catch (error) {
    console.error('Update holdings error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * Parse CSV content into fund objects
 * Expected CSV format:
 * 基金名称,起购信息,重仓股代码,重仓股名称,权重
 * Fund rows with same name are grouped
 */
function parseCSV(content) {
  const lines = content.trim().split('\n');
  if (lines.length < 2) return [];

  const fundsMap = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map(c => c.trim());
    if (cols.length < 5) continue;

    const [fundName, purchaseInfo, ticker, stockName, weight] = cols;
    if (!fundsMap.has(fundName)) {
      fundsMap.set(fundName, {
        name: fundName,
        purchaseInfo,
        holdings: [],
      });
    }
    fundsMap.get(fundName).holdings.push({
      ticker,
      name: stockName,
      weight: parseFloat(weight) || 0,
    });
  }

  return [...fundsMap.values()];
}

// ─── GET /api/indices ─ Get index data ──────────────────────────────────
app.get('/api/indices', async (req, res) => {
  try {
    const data = await getIndexData();
    res.json({ success: true, data });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── POST /api/refresh ─ Force refresh ──────────────────────────────────
app.post('/api/refresh', (req, res) => {
  clearCache();
  res.json({ success: true, message: '缓存已清除，下次请求将获取最新数据' });
});

// ─── Start server ───────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`🚀 海外基金盘前模型观察系统已启动: http://localhost:${PORT}`);
});
