/**
 * EastMoney (天天基金) API Service
 */

/**
 * Search fund by name keyword
 * @param {string} keyword 
 * @returns {Promise<{code: string, name: string}|null>}
 */
async function searchFund(keyword) {
  try {
    const url = `http://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx?m=1&key=${encodeURIComponent(keyword)}`;
    const res = await fetch(url);
    const data = await res.json();
    if (data.Datas && data.Datas.length > 0) {
      // Return the first match
      return {
        code: data.Datas[0].CODE,
        name: data.Datas[0].NAME
      };
    }
    return null;
  } catch (error) {
    console.error(`Error searching fund ${keyword}:`, error.message);
    return null;
  }
}

/**
 * Get fund holdings by fund code
 * @param {string} fundCode 
 * @returns {Promise<Array<{ticker: string, name: string, weight: number}>>}
 */
async function getHoldings(fundCode) {
  try {
    const url = `https://fundmobapi.eastmoney.com/FundMNewApi/FundMNInverstPosition?FCODE=${fundCode}&deviceid=Wap&plat=Wap&product=EFund&version=2.0.0`;
    const res = await fetch(url);
    const data = await res.json();
    
    if (data.Datas && data.Datas.fundStocks) {
      return data.Datas.fundStocks.map(stock => {
        let ticker = stock.GPDM;
        // Fix for HK stocks, e.g. "00700" -> "0700.HK", or US stocks usually keep their ticker
        if (/^\d{5}$/.test(ticker)) {
           // Eastmoney HK stocks often 5 digits, Yahoo needs .HK
           ticker = ticker.slice(1) + '.HK';
        }
        
        return {
          ticker: ticker,
          name: stock.GPJC,
          weight: parseFloat(stock.JZBL) || 0
        };
      });
    }
    return [];
  } catch (error) {
    console.error(`Error fetching holdings for ${fundCode}:`, error.message);
    return [];
  }
}

export {
  searchFund,
  getHoldings
};
