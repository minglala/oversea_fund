/**
 * Market Data Service
 * Uses Yahoo Finance v8 API directly for more reliable access
 */

// Cache: { ticker: { data, timestamp } }
const cache = new Map();
const CACHE_TTL = 5 * 60 * 1000; // 5 minutes

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Fetch quote from Yahoo Finance v8 API directly
 */
async function fetchYahooQuote(ticker) {
  // Use range=1d to ensure we get exactly 1 day change (current vs previous close)
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1d`;

  const res = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
    },
  });

  if (!res.ok) {
    throw new Error(`Yahoo API ${res.status}: ${res.statusText}`);
  }

  const json = await res.json();
  const result = json.chart?.result?.[0];
  if (!result) throw new Error('No data returned');

  const meta = result.meta;
  const quotes = result.indicators?.quote?.[0];
  const timestamps = result.timestamp || [];

  // Current/latest price
  const currentPrice = meta.regularMarketPrice || 0;
  // Always use chartPreviousClose for a strict 1-day change relative to the regular session
  const previousClose = meta.chartPreviousClose || meta.previousClose || 0;

  // Calculate change
  let changePercent = 0;
  if (previousClose > 0) {
    changePercent = ((currentPrice - previousClose) / previousClose) * 100;
  }

  // Check for pre/post market
  const marketState = meta.currentTradingPeriod?.pre ? 'AVAILABLE' : 'REGULAR';

  return {
    ticker,
    name: meta.shortName || meta.symbol || ticker,
    price: currentPrice,
    previousClose,
    changePercent: parseFloat(changePercent.toFixed(4)),
    marketState,
    source: 'yahooV8',
    currency: meta.currency || 'USD',
    regularMarketPrice: currentPrice,
    regularMarketChangePercent: changePercent,
  };
}

/**
 * Get quote for a single ticker, with caching and retry
 */
async function getQuote(ticker, retries = 2) {
  const now = Date.now();
  const cached = cache.get(ticker);
  if (cached && (now - cached.timestamp) < CACHE_TTL) {
    return cached.data;
  }

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const data = await fetchYahooQuote(ticker);
      cache.set(ticker, { data, timestamp: Date.now() });
      return data;
    } catch (error) {
      console.error(`[Attempt ${attempt + 1}] Failed to fetch ${ticker}:`, error.message);
      if (attempt < retries) {
        await delay(1000 * (attempt + 1));
      }
    }
  }

  if (cached) return cached.data;
  return {
    ticker,
    name: ticker,
    price: 0,
    changePercent: 0,
    marketState: 'ERROR',
    source: 'error',
    error: 'Failed after retries',
  };
}

/**
 * Get quotes for multiple tickers (deduplicated, batched)
 */
async function getMultipleQuotes(tickers) {
  const unique = [...new Set(tickers)];
  const results = {};

  // Fetch in parallel batches of 5
  const BATCH_SIZE = 5;
  for (let i = 0; i < unique.length; i += BATCH_SIZE) {
    const batch = unique.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.allSettled(
      batch.map(ticker => getQuote(ticker))
    );
    batchResults.forEach((result, idx) => {
      if (result.status === 'fulfilled') {
        results[batch[idx]] = result.value;
      } else {
        results[batch[idx]] = {
          ticker: batch[idx],
          changePercent: 0,
          error: result.reason?.message,
        };
      }
    });
    // Small delay between batches
    if (i + BATCH_SIZE < unique.length) {
      await delay(300);
    }
  }

  return results;
}

/**
 * Determine the benchmark index ticker for a fund based on its name and holdings
 */
function getFundBenchmark(fund) {
  const name = fund.name || '';
  if (name.includes('标普') || name.includes('美国消费')) return '^GSPC';
  if (name.includes('道琼斯')) return '^DJI';
  if (name.includes('纳斯达克') || name.includes('纳指')) return '^NDX';
  if (name.includes('生物科技')) return '^NBI';
  if (name.includes('石油') || name.includes('油气')) return 'XOP';
  if (name.includes('亚洲') || name.includes('香港') || name.includes('恒生')) return '^HSI';
  
  // Look at holdings to infer market if name doesn't match
  const hkCount = (fund.holdings || []).filter(h => h.ticker.endsWith('.HK')).length;
  if (hkCount > 0 && hkCount > fund.holdings.length / 2) return '^HSI';
  
  // Default for tech/QDII
  return '^NDX';
}

/**
 * Calculate fund estimate based on weighted holdings and benchmark for remaining weight
 */
function calcFundEstimate(fund, quotes) {
  let weightedChange = 0;
  let knownWeight = 0;

  for (const h of fund.holdings) {
    const quote = quotes[h.ticker];
    if (quote && quote.changePercent !== undefined) {
      weightedChange += (h.weight / 100) * quote.changePercent;
      knownWeight += h.weight;
    }
  }

  // Calculate unrevealed portion
  if (knownWeight < 100) {
    let unrevealedWeight = 100 - knownWeight;
    if (unrevealedWeight < 0) unrevealedWeight = 0;
    
    const benchmarkTicker = getFundBenchmark(fund);
    const benchmarkQuote = quotes[benchmarkTicker];
    if (benchmarkQuote && benchmarkQuote.changePercent !== undefined) {
      weightedChange += (unrevealedWeight / 100) * benchmarkQuote.changePercent;
    }
  }

  return parseFloat(weightedChange.toFixed(4));
}

/**
 * Index configuration
 */
const INDEX_CONFIG = [
  { name: '纳指100 (盘前)', ticker: '^NDX', type: 'percent' },
  { name: '标普500 (盘前)', ticker: '^GSPC', type: 'percent' },
  { name: '油气开采 (盘前)', ticker: 'XOP', type: 'percent' },
  { name: '现货黄金 (实时)', ticker: 'GC=F', type: 'percent' },
  { name: 'VIX恐慌指数 (实时)', ticker: '^VIX', type: 'value' },
];

/**
 * Get index data
 */
async function getIndexData() {
  const tickers = INDEX_CONFIG.map(c => c.ticker);
  const quotes = await getMultipleQuotes(tickers);

  return INDEX_CONFIG.map((config, idx) => {
    const quote = quotes[config.ticker] || {};
    const today = new Date().toISOString().split('T')[0];
    return {
      id: idx + 1,
      name: config.name,
      ticker: config.ticker,
      type: config.type,
      value: config.type === 'value' ? quote.price : quote.changePercent,
      changePercent: quote.changePercent,
      price: quote.price,
      baseDate: today,
    };
  });
}

function clearCache() {
  cache.clear();
}

export {
  getQuote,
  getMultipleQuotes,
  calcFundEstimate,
  getIndexData,
  clearCache,
  INDEX_CONFIG,
  getFundBenchmark,
};
