/**
 * API Client - 封装所有后端请求
 */
const API = {
  /** 获取所有基金（含实时估值） */
  async getFunds() {
    const res = await fetch('/api/funds');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },

  /** 新增基金 */
  async addFund(fund) {
    const res = await fetch('/api/funds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fund),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },

  /** 更新基金 */
  async updateFund(id, fund) {
    const res = await fetch(`/api/funds/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fund),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },

  /** 删除基金 */
  async deleteFund(id) {
    const res = await fetch(`/api/funds/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },

  /** 导入基金（文件上传） */
  async importFunds(file) {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch('/api/funds/import', { method: 'POST', body: form });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },

  /** 自动更新所有基金的重仓数据 */
  async updateHoldings() {
    const res = await fetch('/api/funds/update-holdings', { method: 'POST' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },

  /** 获取指数数据 */
  async getIndices() {
    const res = await fetch('/api/indices');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },

  /** 强制刷新缓存 */
  async refresh() {
    const res = await fetch('/api/refresh', { method: 'POST' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  },
};
