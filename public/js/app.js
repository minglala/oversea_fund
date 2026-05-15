/**
 * 海外基金盘前模型观察 - 前端主逻辑
 */
(function () {
  // ─── State ───────────────────────────────────────────────────────────────
  let fundsData = [];
  let autoRefreshTimer = null;
  const AUTO_REFRESH_INTERVAL = 2 * 60 * 60 * 1000; // 2 hours

  // ─── DOM Elements ────────────────────────────────────────────────────────
  const $ = (sel) => document.querySelector(sel);
  const fundTableBody = $('#fundTableBody');
  const indexTableBody = $('#indexTableBody');
  const loadingOverlay = $('#loadingOverlay');
  const toastEl = $('#toast');

  // ─── Init ────────────────────────────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', () => {
    loadData();
    bindEvents();
    startAutoRefresh();
  });

  // ─── Data Loading ────────────────────────────────────────────────────────
  async function loadData() {
    showLoading(true);
    try {
      const [fundsRes, indicesRes] = await Promise.all([
        API.getFunds(),
        API.getIndices(),
      ]);

      if (fundsRes.success) {
        fundsData = fundsRes.data;
        $('#observeDate').textContent = fundsRes.observeDate;
        $('#generateTime').textContent = fundsRes.generateTime;
        renderFundTable(fundsRes.data);
      }

      if (indicesRes.success) {
        renderIndexTable(indicesRes.data);
      }
    } catch (err) {
      console.error('Load data error:', err);
      showToast('数据加载失败: ' + err.message, 'error');
    } finally {
      showLoading(false);
    }
  }

  // ─── Render Fund Table ───────────────────────────────────────────────────
  function renderFundTable(funds) {
    fundTableBody.innerHTML = funds.map((fund, idx) => {
      const est = fund.estimate || 0;
      const sign = est > 0 ? '+' : '';
      const cls = est > 0 ? 'val-positive' : est < 0 ? 'val-negative' : 'val-neutral';

      return `<tr>
        <td class="col-index">${idx + 1}</td>
        <td class="col-name"><a class="fund-name" data-id="${fund.id}" title="查看重仓股明细">${escHtml(fund.name)}</a></td>
        <td class="col-estimate ${cls}">${sign}${est.toFixed(2)}%</td>
        <td class="col-info">${escHtml(fund.purchaseInfo)}</td>
        <td class="col-actions">
          <div class="action-btns">
            <button class="btn-ghost" data-action="edit" data-id="${fund.id}" title="编辑">✏️</button>
            <button class="btn-ghost" data-action="delete" data-id="${fund.id}" title="删除">🗑️</button>
          </div>
        </td>
      </tr>`;
    }).join('');
  }

  // ─── Render Index Table ──────────────────────────────────────────────────
  function renderIndexTable(indices) {
    indexTableBody.innerHTML = indices.map((item, idx) => {
      let display, cls;
      if (item.type === 'value') {
        display = item.price != null ? item.price.toFixed(2) : '--';
        cls = '';
      } else {
        const val = item.changePercent || 0;
        const sign = val > 0 ? '+' : '';
        display = `${sign}${val.toFixed(2)}%`;
        cls = val > 0 ? 'val-positive' : val < 0 ? 'val-negative' : 'val-neutral';
      }

      return `<tr>
        <td class="col-index">${idx + 1}</td>
        <td class="col-name">${escHtml(item.name)}</td>
        <td class="col-estimate ${cls}">${display}</td>
        <td class="col-date">${item.baseDate}</td>
      </tr>`;
    }).join('');
  }

  // ─── Event Binding ───────────────────────────────────────────────────────
  function bindEvents() {
    // Toolbar
    $('#btnRefresh').addEventListener('click', handleRefresh);
    $('#btnAutoUpdate').addEventListener('click', handleAutoUpdate);
    $('#btnAdd').addEventListener('click', () => openEditModal(null));
    $('#btnImport').addEventListener('click', () => openModal('importModal'));

    // Fund table actions (delegation)
    fundTableBody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action]');
      if (btn) {
        const id = parseInt(btn.dataset.id);
        if (btn.dataset.action === 'edit') openEditModal(id);
        if (btn.dataset.action === 'delete') handleDelete(id);
        return;
      }
      const nameLink = e.target.closest('.fund-name');
      if (nameLink) {
        const id = parseInt(nameLink.dataset.id);
        openDetailModal(id);
      }
    });

    // Edit modal
    $('#btnModalClose').addEventListener('click', () => closeModal('editModal'));
    $('#btnModalCancel').addEventListener('click', () => closeModal('editModal'));
    $('#btnModalSave').addEventListener('click', handleSave);
    $('#btnAddHolding').addEventListener('click', addHoldingRow);

    // Import modal
    $('#btnImportClose').addEventListener('click', () => closeModal('importModal'));
    $('#btnImportCancel').addEventListener('click', () => closeModal('importModal'));
    $('#btnImportSubmit').addEventListener('click', handleImport);

    // File upload
    const uploadArea = $('#fileUploadArea');
    const fileInput = $('#importFile');
    uploadArea.addEventListener('click', () => fileInput.click());
    uploadArea.addEventListener('dragover', (e) => { e.preventDefault(); uploadArea.classList.add('drag-over'); });
    uploadArea.addEventListener('dragleave', () => uploadArea.classList.remove('drag-over'));
    uploadArea.addEventListener('drop', (e) => {
      e.preventDefault();
      uploadArea.classList.remove('drag-over');
      if (e.dataTransfer.files.length) {
        fileInput.files = e.dataTransfer.files;
        $('#selectedFile').textContent = `已选择: ${e.dataTransfer.files[0].name}`;
      }
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files.length) {
        $('#selectedFile').textContent = `已选择: ${fileInput.files[0].name}`;
      }
    });

    // Detail modal
    $('#btnDetailClose').addEventListener('click', () => closeModal('detailModal'));
    $('#btnDetailOk').addEventListener('click', () => closeModal('detailModal'));
  }

  // ─── Refresh ─────────────────────────────────────────────────────────────
  async function handleRefresh() {
    try {
      await API.refresh();
      await loadData();
      showToast('数据已刷新', 'success');
    } catch (err) {
      showToast('刷新失败: ' + err.message, 'error');
    }
  }

  // ─── Auto Update Holdings ────────────────────────────────────────────────
  async function handleAutoUpdate() {
    if (!confirm('这将会从天天基金网匹配并更新所有基金的最新的全称和重仓股数据。是否继续？')) {
      return;
    }
    
    showLoading(true);
    $('#loadingOverlay').querySelector('p').textContent = '正在获取最新基金数据，可能需要10-20秒，请稍候...';
    try {
      const res = await API.updateHoldings();
      await loadData();
      showToast(`更新完成，成功匹配更新了 ${res.updatedCount} 只基金`, 'success');
    } catch (err) {
      showToast('更新失败: ' + err.message, 'error');
    } finally {
      $('#loadingOverlay').querySelector('p').textContent = '正在获取实时数据...';
      showLoading(false);
    }
  }

  // ─── Edit Modal ──────────────────────────────────────────────────────────
  function openEditModal(fundId) {
    const isNew = fundId === null;
    $('#modalTitle').textContent = isNew ? '新增基金' : '编辑基金';

    if (isNew) {
      $('#editFundId').value = '';
      $('#editFundName').value = '';
      $('#editPurchaseInfo').value = '';
      $('#holdingsTableBody').innerHTML = '';
      addHoldingRow();
    } else {
      const fund = fundsData.find(f => f.id === fundId);
      if (!fund) return;
      $('#editFundId').value = fund.id;
      $('#editFundName').value = fund.name;
      $('#editPurchaseInfo').value = fund.purchaseInfo;
      $('#holdingsTableBody').innerHTML = '';
      fund.holdings.forEach(h => addHoldingRow(h));
    }

    openModal('editModal');
  }

  function addHoldingRow(data) {
    const tbody = $('#holdingsTableBody');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input type="text" class="h-ticker" value="${escAttr(data?.ticker || '')}" placeholder="如 AAPL"></td>
      <td><input type="text" class="h-name" value="${escAttr(data?.name || '')}" placeholder="如 苹果"></td>
      <td><input type="number" class="h-weight" value="${data?.weight || ''}" placeholder="如 15.0" step="0.1" min="0" max="100"></td>
      <td><button class="btn-remove" title="删除">✕</button></td>
    `;
    tr.querySelector('.btn-remove').addEventListener('click', () => tr.remove());
    tbody.appendChild(tr);
  }

  async function handleSave() {
    const id = $('#editFundId').value;
    const name = $('#editFundName').value.trim();
    const purchaseInfo = $('#editPurchaseInfo').value.trim();

    if (!name) {
      showToast('请输入基金名称', 'error');
      return;
    }

    // Collect holdings
    const rows = $('#holdingsTableBody').querySelectorAll('tr');
    const holdings = [];
    rows.forEach(row => {
      const ticker = row.querySelector('.h-ticker').value.trim().toUpperCase();
      const hName = row.querySelector('.h-name').value.trim();
      const weight = parseFloat(row.querySelector('.h-weight').value) || 0;
      if (ticker && weight > 0) {
        holdings.push({ ticker, name: hName || ticker, weight });
      }
    });

    try {
      if (id) {
        await API.updateFund(parseInt(id), { name, purchaseInfo, holdings });
        showToast('基金已更新', 'success');
      } else {
        await API.addFund({ name, purchaseInfo, holdings });
        showToast('基金已添加', 'success');
      }
      closeModal('editModal');
      await loadData();
    } catch (err) {
      showToast('保存失败: ' + err.message, 'error');
    }
  }

  // ─── Delete ──────────────────────────────────────────────────────────────
  async function handleDelete(id) {
    const fund = fundsData.find(f => f.id === id);
    if (!fund) return;
    if (!confirm(`确定删除「${fund.name}」？`)) return;

    try {
      await API.deleteFund(id);
      showToast('基金已删除', 'success');
      await loadData();
    } catch (err) {
      showToast('删除失败: ' + err.message, 'error');
    }
  }

  // ─── Import ──────────────────────────────────────────────────────────────
  async function handleImport() {
    const fileInput = $('#importFile');
    if (!fileInput.files.length) {
      showToast('请选择文件', 'error');
      return;
    }

    try {
      const result = await API.importFunds(fileInput.files[0]);
      showToast(`成功导入 ${result.imported} 只基金`, 'success');
      closeModal('importModal');
      fileInput.value = '';
      $('#selectedFile').textContent = '';
      await loadData();
    } catch (err) {
      showToast('导入失败: ' + err.message, 'error');
    }
  }

  // ─── Detail Modal ────────────────────────────────────────────────────────
  function openDetailModal(fundId) {
    const fund = fundsData.find(f => f.id === fundId);
    if (!fund) return;

    $('#detailTitle').textContent = `${fund.name} - 重仓股明细`;

    const tbody = $('#detailTableBody');
    tbody.innerHTML = fund.holdings.map(h => {
      const change = h.currentChange || 0;
      const sign = change > 0 ? '+' : '';
      const cls = change > 0 ? 'val-positive' : change < 0 ? 'val-negative' : 'val-neutral';
      const contrib = (h.weight / 100) * change;
      const contribSign = contrib > 0 ? '+' : '';
      const contribCls = contrib > 0 ? 'val-positive' : contrib < 0 ? 'val-negative' : 'val-neutral';

      return `<tr>
        <td>${escHtml(h.ticker)}</td>
        <td>${escHtml(h.name)}</td>
        <td>${h.weight.toFixed(1)}%</td>
        <td class="${cls}">${sign}${change.toFixed(2)}%</td>
        <td class="${contribCls}">${contribSign}${contrib.toFixed(4)}%</td>
      </tr>`;
    }).join('');

    const est = fund.estimate || 0;
    const totalWeight = fund.holdings.reduce((s, h) => s + h.weight, 0);
    const estSign = est > 0 ? '+' : '';
    const estCls = est > 0 ? 'val-positive' : est < 0 ? 'val-negative' : '';
    $('#detailSummary').innerHTML =
      `重仓股覆盖权重: <strong>${totalWeight.toFixed(1)}%</strong>　|　` +
      `加权估值变动: <strong class="${estCls}">${estSign}${est.toFixed(2)}%</strong>`;

    openModal('detailModal');
  }

  // ─── Modal Helpers ───────────────────────────────────────────────────────
  function openModal(id) {
    document.getElementById(id).classList.add('active');
  }

  function closeModal(id) {
    document.getElementById(id).classList.remove('active');
  }

  // ─── UI Helpers ──────────────────────────────────────────────────────────
  function showLoading(show) {
    loadingOverlay.classList.toggle('hidden', !show);
  }

  function showToast(msg, type = 'info') {
    toastEl.textContent = msg;
    toastEl.className = `toast ${type} show`;
    clearTimeout(toastEl._timer);
    toastEl._timer = setTimeout(() => {
      toastEl.classList.remove('show');
    }, 3000);
  }

  function escHtml(str) {
    if (!str) return '';
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function escAttr(str) {
    return (str || '').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // ─── Auto Refresh ────────────────────────────────────────────────────────
  function startAutoRefresh() {
    if (autoRefreshTimer) clearInterval(autoRefreshTimer);
    autoRefreshTimer = setInterval(() => {
      loadData();
    }, AUTO_REFRESH_INTERVAL);
  }
})();
