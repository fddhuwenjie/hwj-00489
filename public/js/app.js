const API_BASE = 'http://localhost:8489/api';

const app = {
  token: localStorage.getItem('voting_token') || '',
  user: JSON.parse(localStorage.getItem('voting_user') || 'null'),
  currentPage: 'login',
  currentPollId: null,
  previousPage: 'home',
  optionCount: 2,
  allUsers: [],
  polls: [],
  currentFilter: 'all',

  init() {
    if (this.token && this.user) {
      this.showPage('home');
      this.loadPolls();
    } else {
        this.showPage('login');
      }
    this.updateUserDisplay();
  },

  showPage(page) {
    this.currentPage = page;
    
    document.getElementById('login-page').classList.add('hidden');
    document.getElementById('home-page').classList.add('hidden');
    document.getElementById('create-page').classList.add('hidden');
    document.getElementById('poll-page').classList.add('hidden');
    document.getElementById('results-page').classList.add('hidden');
    
    document.getElementById('header').classList.add('hidden');

    if (page === 'login') {
      document.getElementById('login-page').classList.remove('hidden');
    } else {
      document.getElementById('header').classList.remove('hidden');
      document.getElementById(`${page}-page`).classList.remove('hidden');
      
      document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.classList.remove('active');
        if (btn.dataset.page === page) btn.classList.add('active');
      });
    }
  },

  navigate(page) {
    if (page === 'home') {
      this.showPage('home');
      this.loadPolls();
    } else if (page === 'create') {
      this.showPage('create');
      this.initCreateForm();
    }
  },

  updateUserDisplay() {
    const el = document.getElementById('userDisplay');
    if (this.user) {
      el.textContent = this.user.display_name || this.user.username;
    }
  },

  switchAuthTab(tab) {
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
    document.querySelector(`.auth-tab:nth-child(${tab === 'login' ? '1' : '2'})`).classList.add('active');
    
    document.getElementById('login-form').classList.toggle('hidden', tab !== 'login');
    document.getElementById('register-form').classList.toggle('hidden', tab !== 'register');
    document.getElementById('auth-error').classList.add('hidden');
  },

  async handleLogin(e) {
    e.preventDefault();
    const username = document.getElementById('login-username').value;
    const password = document.getElementById('login-password').value;

    try {
      const res = await fetch(`${API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });

      const data = await res.json();
      
      if (res.ok) {
        this.token = data.token;
        this.user = data.user;
        localStorage.setItem('voting_token', data.token);
        localStorage.setItem('voting_user', JSON.stringify(data.user));
        this.updateUserDisplay();
        this.showPage('home');
        this.loadPolls();
        this.showToast('登录成功', 'success');
      } else {
        this.showAuthError(data.error);
      }
    } catch (err) {
      this.showAuthError('网络错误');
    }
  },

  async handleRegister(e) {
    e.preventDefault();
    const username = document.getElementById('register-username').value;
    const password = document.getElementById('register-password').value;
    const displayName = document.getElementById('register-displayname').value;

    try {
      const res = await fetch(`${API_BASE}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password, display_name: displayName })
      });

      const data = await res.json();
      
      if (res.ok) {
        this.token = data.token;
        this.user = data.user;
        localStorage.setItem('voting_token', data.token);
        localStorage.setItem('voting_user', JSON.stringify(data.user));
        this.updateUserDisplay();
        this.showPage('home');
        this.loadPolls();
        this.showToast('注册成功', 'success');
      } else {
        this.showAuthError(data.error);
      }
    } catch (err) {
      this.showAuthError('网络错误');
    }
  },

  showAuthError(msg) {
    const el = document.getElementById('auth-error');
    el.textContent = msg;
    el.classList.remove('hidden');
  },

  logout() {
    this.token = '';
    this.user = null;
    localStorage.removeItem('voting_token');
    localStorage.removeItem('voting_user');
    this.showPage('login');
  },

  async request(url, options = {}) {
    const headers = {
      'Content-Type': 'application/json',
      ...options.headers
    };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    
    const res = await fetch(`${API_BASE}${url}`, {
      ...options,
      headers
    });

    if (res.status === 401) {
      this.logout();
      throw new Error('未授权');
    }

    return res;
  },

  async loadPolls() {
    try {
      const res = await this.request('/polls');
      const data = await res.json();
      this.polls = data;
      this.renderPolls();
    } catch (err) {
      console.error('加载投票失败', err);
    }
  },

  filterPolls(filter) {
    this.currentFilter = filter;
    document.querySelectorAll('.filter-tab').forEach(t => t.classList.remove('active'));
    event.target.classList.add('active');
    this.renderPolls();
  },

  renderPolls() {
    const container = document.getElementById('polls-list');
    
    let filtered = this.polls;
    if (this.currentFilter === 'active') {
      filtered = this.polls.filter(p => p.status === 'active' && (!p.deadline || new Date(p.deadline) > new Date()));
    } else if (this.currentFilter === 'ended') {
      filtered = this.polls.filter(p => p.status === 'ended' || (p.deadline && new Date(p.deadline) < new Date()));
    }

    if (filtered.length === 0) {
      container.innerHTML = '<div style="grid-column: 1/-1; text-align: center; padding: 40px; color: #999;">暂无投票</div>';
      return;
    }

    container.innerHTML = filtered.map(poll => {
      const typeNames = {
        single: '单选',
        multiple: '多选',
        ranked: '排序',
        score: '评分',
        weighted: '权重分配'
      };
      
      let statusText = poll.status === 'active' ? '进行中' : (poll.status === 'ended' ? '已结束' : '草稿');
      let statusClass = poll.status === 'active' ? 'status-active' : (poll.status === 'ended' ? 'status-ended' : 'status-draft');
      
      if (poll.status === 'active' && poll.deadline && new Date(poll.deadline) < new Date()) {
        statusText = '已结束';
        statusClass = 'status-ended';
      }

      return `
        <div class="poll-card" onclick="app.viewPoll(${poll.id})">
          <div class="poll-card-header">
            <div class="poll-card-title">${poll.title}</div>
            <span class="poll-status ${statusClass}">${statusText}</span>
          </div>
          <p class="poll-card-desc">${poll.description || '暂无描述'}</p>
          <div class="poll-card-meta">
            <span class="poll-type-badge">${typeNames[poll.type] || poll.type}</span>
            <span>👥 ${poll.total_voted}/${poll.total_invited}人</span>
            <span>📋 ${poll.options.length}个选项</span>
          </div>
          ${poll.has_voted ? '<div style="margin-top:12px; color: #00a854; font-size: 13px;">✓ 已投票</div>' : ''}
        </div>
      `;
    }).join('');
  },

  async viewPoll(pollId) {
    this.currentPollId = pollId;
    this.showPage('poll');
    await this.loadPollDetail();
  },

  async loadPollDetail() {
    try {
      const res = await this.request(`/polls/${this.currentPollId}`);
      const poll = await res.json();
      this.renderPollDetail(poll);
    } catch (err) {
      console.error('加载投票详情失败', err);
    }
  },

  renderPollDetail(poll) {
    const container = document.getElementById('poll-detail');
    
    const typeNames = {
      single: '单选投票（简单多数制）',
      multiple: '多选投票（批准投票）',
      ranked: '排序投票（Borda计数法）',
      score: '评分投票（0-10分均值）',
      weighted: '权重分配（100分分配）'
    };

    let statusText = poll.status === 'active' ? '进行中' : (poll.status === 'ended' ? '已结束' : '草稿');
    let statusClass = poll.status === 'active' ? 'status-active' : (poll.status === 'ended' ? 'status-ended' : 'status-draft');
    
    if (poll.status === 'active' && poll.deadline && new Date(poll.deadline) < new Date()) {
      statusText = '已结束';
      statusClass = 'status-ended';
    }

    const isEnded = poll.status === 'ended' || (poll.deadline && new Date(poll.deadline) < new Date());
    const canVote = !isEnded && poll.status === 'active';
    const isCreator = poll.is_creator;

    let votingSection = '';
    
    if (canVote && !poll.has_voted) {
      votingSection = this.renderVotingForm(poll);
    } else if (canVote && poll.has_voted) {
      votingSection = this.renderVotedSection(poll);
    }

    container.innerHTML = `
      <div class="poll-detail-container">
        <div class="poll-detail-header">
          <h2>${poll.title}</h2>
          <p class="poll-detail-desc">${poll.description || '暂无描述'}</p>
          <div class="poll-detail-info">
            <span class="poll-status ${statusClass}">${statusText}</span>
            <span>📊 ${typeNames[poll.type]}</span>
            <span>👤 创建者：${poll.creator_name}</span>
            ${poll.deadline ? `<span>⏰ 截止：${new Date(poll.deadline).toLocaleString('zh-CN')}</span>` : ''}
            ${poll.is_anonymous ? '<span>🕶️ 匿名投票</span>' : ''}
            ${poll.allow_abstain ? '<span>✋ 允许弃权</span>' : ''}
            ${poll.total_rounds > 1 ? `<span>🔄 第 ${poll.current_round} 轮 / 共 ${poll.total_rounds} 轮</span>` : ''}
            ${poll.weighted_voting ? '<span>⚖️ 加权投票</span>' : ''}
          </div>
        </div>
        <div class="poll-detail-body">
          ${isCreator ? `
            <div class="admin-actions">
              <button class="btn btn-outline btn-sm" onclick="app.viewResults()">📊 查看结果</button>
              <button class="btn btn-outline btn-sm" onclick="app.exportResults()">📥 导出结果</button>
              ${poll.total_rounds > 1 && !isEnded ? '<button class="btn btn-outline btn-sm" onclick="app.nextRound()">⏭️ 下一轮</button>' : ''}
              ${!isEnded ? '<button class="btn btn-danger btn-sm" onclick="app.endPoll()">🔚 结束投票</button>' : ''}
              <button class="btn btn-outline btn-sm" onclick="app.viewAuditLog()">📋 审计日志</button>
            </div>
          ` : ''}
          
          ${votingSection}
          
          ${isEnded ? `
            <div class="results-section">
              <h3>投票结果</h3>
              <button class="btn btn-outline btn-sm" onclick="app.viewResults()">📊 查看详细结果</button>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  },

  renderVotingForm(poll) {
    const activeOptions = poll.options.filter(o => !o.eliminated);
    
    let optionsHtml = '';

    switch (poll.type) {
      case 'single':
        optionsHtml = `
          <div class="single-option-list">
            ${activeOptions.map(opt => `
              <label class="vote-option-item" onclick="this.querySelector('input').checked = true; app.updateSingleVote()">
              <input type="radio" name="vote-option" value="${opt.id}" onchange="app.updateSingleVote()">
              <span>${opt.text}</span>
            </label>
            `).join('')}
          </div>
        `;
        break;

      case 'multiple':
        optionsHtml = `
          <div class="multiple-option-list">
            ${activeOptions.map(opt => `
              <label class="vote-option-item">
                <input type="checkbox" value="${opt.id}" onchange="app.updateMultipleVote()">
                <span>${opt.text}</span>
              </label>
            `).join('')}
          </div>
        `;
        break;

      case 'ranked':
        optionsHtml = `
          <div class="rank-option-list" id="rank-list">
            ${activeOptions.map((opt, i) => `
              <div class="rank-option-item" data-id="${opt.id}">
                <div class="rank-number">${i + 1}</div>
                <div class="rank-option-text">${opt.text}</div>
                <div class="rank-buttons">
                  <button class="rank-btn" onclick="app.moveRank(${opt.id}, -1)">↑</button>
                  <button class="rank-btn" onclick="app.moveRank(${opt.id}, 1)">↓</button>
                </div>
              </div>
            `).join('')}
          </div>
          <p style="font-size: 12px; color: #999; margin-top: 8px;">使用上下箭头调整排名，第1名为最佳选项</p>
        `;
        break;

      case 'score':
        optionsHtml = `
          <div class="score-option-list">
            ${activeOptions.map(opt => `
              <div class="score-option-item">
                <div class="score-option-text">${opt.text}</div>
                <input type="range" class="score-slider" id="score-${opt.id}" 
                  min="0" max="10" step="1" value="5" 
                  oninput="app.updateScore(${opt.id})">
                <div class="score-value" id="score-value-${opt.id}">5</div>
              </div>
            `).join('')}
          </div>
        `;
        break;

      case 'weighted':
        optionsHtml = `
          <div class="weight-option-list">
            ${activeOptions.map((opt, i) => `
              <div class="weight-option-item">
                <div class="weight-option-text">${opt.text}</div>
                <input type="number" class="weight-input" id="weight-${opt.id}" 
                  min="0" max="100" value="${Math.floor(100 / activeOptions.length)}" 
                  oninput="app.updateWeight()">
                <span class="weight-unit">分</span>
              </div>
            `).join('')}
          </div>
          <div class="weight-total">总计：<strong id="weight-total">100</strong> / 100 分</div>
        `;
        break;
    }

    return `
      <div class="voting-section">
      <h3>请投票</h3>
      ${optionsHtml}
      ${poll.allow_abstain ? `
        <label class="abstain-option" id="abstain-label" onclick="app.toggleAbstain()">
          <input type="checkbox" id="abstain-checkbox" onchange="app.toggleAbstain()">
          <span>弃权</span>
        </label>
      ` : ''}
      <div class="vote-actions">
        <button class="btn btn-primary" onclick="app.submitVote()">提交投票</button>
      </div>
    </div>
    `;
  },

  renderVotedSection(poll) {
    let voteText = '';
    const voteData = poll.user_vote.data;
    
    if (poll.user_vote.is_abstain) {
      voteText = '您选择了弃权';
    } else {
      switch (poll.type) {
        case 'single':
          const opt = poll.options.find(o => o.id === voteData.option_id);
          voteText = `您的选择：${opt?.text || '未知'}`;
          break;
        case 'multiple':
          const opts = voteData.option_ids.map(id => poll.options.find(o => o.id === id)?.text).join('、');
          voteText = `您的选择：${opts}`;
          break;
        case 'ranked':
          voteText = '您已完成排序投票';
          break;
        case 'score':
            voteText = '您已完成评分投票';
            break;
        case 'weighted':
          voteText = '您已完成权重分配';
          break;
      }
    }

    const canWithdraw = !poll.deadline || new Date(poll.deadline) > new Date();

    return `
      <div class="voting-section">
        <h3>您已投票</h3>
        <p style="color: #00a854; margin-bottom: 12px;">✓ ${voteText}</p>
        <p style="font-size: 13px; color: #888; margin-bottom: 12px;">
          投票时间：${new Date(poll.user_vote.updated_at).toLocaleString('zh-CN')}
        </p>
        <div class="vote-actions">
          ${canWithdraw ? `
            <button class="btn btn-outline" onclick="app.withdrawVote()">撤回投票</button>
          ` : ''}
          <button class="btn btn-primary" onclick="app.viewResults()">查看结果</button>
        </div>
      </div>
    `;
  },

  updateSingleVote() {
    document.querySelectorAll('.vote-option-item').forEach(item => {
      const input = item.querySelector('input');
      item.classList.toggle('selected', input.checked);
    });
  },

  updateMultipleVote() {
    document.querySelectorAll('.vote-option-item').forEach(item => {
      const input = item.querySelector('input');
      item.classList.toggle('selected', input.checked);
    });
  },

  moveRank(optId, direction) {
    const list = document.getElementById('rank-list');
    const items = Array.from(list.children);
    const idx = items.findIndex(item => parseInt(item.dataset.id) === optId);
    
    const newIdx = idx + direction;
    if (newIdx < 0 || newIdx >= items.length) return;

    const [movedItem] = items.splice(idx, 1);
    items.splice(newIdx, 0, movedItem);
    
    list.innerHTML = '';
    items.forEach((item, i) => {
      item.querySelector('.rank-number').textContent = i + 1;
      list.appendChild(item);
    });
  },

  updateScore(optId) {
    const slider = document.getElementById(`score-${optId}`);
    const valueDisplay = document.getElementById(`score-value-${optId}`);
    valueDisplay.textContent = slider.value;
  },

  updateWeight() {
    let total = 0;
    document.querySelectorAll('.weight-input').forEach(input => {
      total += parseInt(input.value) || 0;
    });
    document.getElementById('weight-total').textContent = total;
    
    const totalEl = document.getElementById('weight-total');
    totalEl.style.color = total === 100 ? '#007bff' : '#ff4d4f';
  },

  toggleAbstain() {
    const checkbox = document.getElementById('abstain-checkbox');
    const label = document.getElementById('abstain-label');
    checkbox.checked = !checkbox.checked;
    label.classList.toggle('selected', checkbox.checked);
  },

  async submitVote() {
    const poll = this.polls.find(p => p.id === this.currentPollId);
    if (!poll) return;

    let voteData = {};
    let isAbstain = false;

    const abstainCheckbox = document.getElementById('abstain-checkbox');
    if (abstainCheckbox && abstainCheckbox.checked) {
      isAbstain = true;
    } else {
      switch (poll.type) {
        case 'single':
          const selected = document.querySelector('input[name="vote-option"]:checked');
          if (!selected) {
            this.showToast('请选择一个选项', 'error');
            return;
          }
          voteData.option_id = parseInt(selected.value);
          break;

        case 'multiple':
          const selectedOptions = Array.from(document.querySelectorAll('.multiple-option-list input:checked'));
          if (selectedOptions.length === 0) {
            this.showToast('请至少选择一个选项', 'error');
            return;
          }
          voteData.option_ids = selectedOptions.map(o => parseInt(o.value));
          break;

        case 'ranked':
          const rankItems = document.querySelectorAll('.rank-option-item');
          voteData.ranking = Array.from(rankItems).map(item => parseInt(item.dataset.id));
          break;

        case 'score':
          voteData.scores = {};
          poll.options.filter(o => !o.eliminated).forEach(opt => {
            const slider = document.getElementById(`score-${opt.id}`);
            if (slider) {
              voteData.scores[opt.id] = parseInt(slider.value);
            }
          });
          break;

        case 'weighted':
          let total = 0;
          voteData.allocations = {};
          poll.options.filter(o => !o.eliminated).forEach(opt => {
            const input = document.getElementById(`weight-${opt.id}`);
            const val = parseInt(input?.value) || 0;
            voteData.allocations[opt.id] = val;
            total += val;
          });
          if (total !== 100) {
            this.showToast('权重总和必须等于100分', 'error');
            return;
          }
          break;
      }
    }

    try {
      const res = await this.request(`/polls/${this.currentPollId}/vote`, {
        method: 'POST',
        body: JSON.stringify({ vote_data: voteData, is_abstain: isAbstain })
      });

      if (res.ok) {
        this.showToast('投票成功', 'success');
        this.loadPollDetail();
        this.loadPolls();
      } else {
        const data = await res.json();
        this.showToast(data.error || '投票失败', 'error');
      }
    } catch (err) {
      this.showToast('网络错误', 'error');
    }
  },

  async withdrawVote() {
    if (!confirm('确定要撤回您的投票吗？')) return;

    try {
      const res = await this.request(`/polls/${this.currentPollId}/vote`, {
        method: 'DELETE'
      });

      if (res.ok) {
        this.showToast('投票已撤回', 'success');
        this.loadPollDetail();
        this.loadPolls();
      } else {
        const data = await res.json();
        this.showToast(data.error || '撤回失败', 'error');
      }
    } catch (err) {
      this.showToast('网络错误', 'error');
    }
  },

  async viewResults() {
    this.previousPage = this.currentPage;
    this.showPage('results');
    await this.loadResults();
  },

  goBackFromResults() {
    this.showPage(this.previousPage);
    if (this.previousPage === 'poll') {
      this.loadPollDetail();
    } else {
      this.loadPolls();
    }
  },

  async loadResults() {
    try {
      const res = await this.request(`/polls/${this.currentPollId}/results`);
      const data = await res.json();
      this.renderResults(data);
    } catch (err) {
      console.error('加载结果失败', err);
    }
  },

  renderResults(data) {
    const container = document.getElementById('results-content');
    const results = data.results;
    const maxScore = Math.max(...results.results.map(r => r.score), 1);

    const colors = ['#007bff', '#00a854', '#fa8c16', '#722ed1', '#eb2f96', '#13c2c2', '#faad14', '#f5222d'];

    let supermajorityHtml = '';
    if (data.supermajority) {
      supermajorityHtml = `
        <div class="supermajority-banner ${data.supermajority.passed ? 'passed' : 'failed'}">
          ${data.supermajority.passed ? '✓ ' : '✗ '}
          条件决议：${data.supermajority.passed ? '通过' : '未通过'}
          （需 ${Math.ceil(data.supermajority.totalVotes * data.supermajority.threshold)} 票，
          实际 ${data.supermajority.yesVotes} 票，
          ${data.supermajority.percentage}%）
        </div>
      `;
    }

    let pieChartHtml = '';
    if (results.type !== 'weighted_allocation' && results.results.length > 0) {
      const total = results.results.reduce((sum, r) => sum + r.score, 0);
      let cumulativePercent = 0;
      const pieSlices = results.results.map((r, i) => {
        const percent = total > 0 ? (r.score / total) * 100 : 0;
        const startAngle = cumulativePercent * 3.6;
        cumulativePercent += percent;
        const endAngle = cumulativePercent * 3.6;
        return { ...r, color: colors[i % colors.length], percent, startAngle, endAngle };
      });

      pieChartHtml = `
        <div class="chart-container">
          <div class="chart-title">饼图</div>
          <div class="pie-chart-container">
            <svg class="pie-chart" viewBox="0 0 100 100">
              ${pieSlices.map(slice => {
                if (slice.percent <= 0) return '';
                const startRad = (slice.startAngle - 90) * Math.PI / 180;
                const endRad = (slice.endAngle - 90) * Math.PI / 180;
                const x1 = 50 + 40 * Math.cos(startRad);
                const y1 = 50 + 40 * Math.sin(startRad);
                const x2 = 50 + 40 * Math.cos(endRad);
                const y2 = 50 + 40 * Math.sin(endRad);
                const largeArc = slice.percent > 50 ? 1 : 0;
                return `<path d="M50,50 L${x1},${y1} A40,40 0 ${largeArc},1 ${x2},${y2} Z" fill="${slice.color}" />`;
              }).join('')}
            </svg>
          </div>
          <div class="pie-legend">
            ${pieSlices.map(slice => `
              <div class="pie-legend-item">
                <div class="pie-legend-color" style="background: ${slice.color}"></div>
                <span>${slice.text} (${slice.percent.toFixed(1)}%)</span>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    const analysis = data.advanced_analysis;
    let analysisHtml = '';
    if (analysis && (analysis.condorcet || analysis.smithSet || analysis.stability)) {
      analysisHtml = `
        <div class="analysis-section">
          <h4>🔬 高级分析</h4>
          ${analysis.condorcet ? `
            <div class="analysis-item">
              <span class="analysis-label">Condorcet赢家</span>
              <span class="analysis-value ${analysis.condorcet.hasWinner ? 'positive' : ''}">
                ${analysis.condorcet.hasWinner ? analysis.condorcet.winnerText : '不存在'}
              </span>
            </div>
          ` : ''}
          ${analysis.smithSet ? `
            <div class="analysis-item">
              <span class="analysis-label">Smith集（${analysis.smithSet.size}个选项）</span>
              <span class="analysis-value">
                ${analysis.smithSet.smithSetTexts?.join('、') || 'N/A'}
              </span>
            </div>
          ` : ''}
          ${analysis.stability ? `
            <div class="analysis-item">
              <span class="analysis-label">结果稳定性</span>
              <span class="analysis-value ${analysis.stability.stable ? 'positive' : 'negative'}">
                ${analysis.stability.stable ? '稳定' : '不稳定'}
                （${analysis.stability.pivotalVoterCount}位关键投票者）
              </span>
            </div>
          ` : ''}
        </div>
      `;
    }

    let votesTableHtml = '';
    if (data.can_see_votes && data.individual_votes && data.individual_votes.length > 0) {
      votesTableHtml = `
        <div class="chart-container">
          <div class="chart-title">📋 投票详情（${data.individual_votes.length}人）</div>
          <table class="votes-table">
            <tr><th>投票者</th><th>投票内容</th><th>时间</th></tr>
            ${data.individual_votes.map(v => {
              let voteText = '';
              if (v.is_abstain) {
                voteText = '弃权';
              } else if (v.vote_data.option_id) {
                const opt = (this.polls.find(p => p.id === this.currentPollId)?.options || []).find(o => o.id === v.vote_data.option_id);
                voteText = opt?.text || '未知';
              } else if (v.vote_data.option_ids) {
                const opts = v.vote_data.option_ids.map(id => {
                  const opt = (this.polls.find(p => p.id === this.currentPollId)?.options || []).find(o => o.id === id);
                  return opt?.text || '未知';
                }).join('、');
                voteText = opts;
              } else if (v.vote_data.ranking) {
                voteText = v.vote_data.ranking.map((id, i) => {
                  const opt = (this.polls.find(p => p.id === this.currentPollId)?.options || []).find(o => o.id === id);
                  return `${i + 1}. ${opt?.text || '未知'}`;
                }).join(' → ');
              } else if (v.vote_data.scores) {
                voteText = Object.entries(v.vote_data.scores).map(([id, score]) => {
                  const opt = (this.polls.find(p => p.id === this.currentPollId)?.options || []).find(o => o.id === parseInt(id));
                  return `${opt?.text || '未知'}: ${score}分`;
                }).join('，');
              } else if (v.vote_data.allocations) {
                voteText = Object.entries(v.vote_data.allocations).map(([id, amt]) => {
                  const opt = (this.polls.find(p => p.id === this.currentPollId)?.options || []).find(o => o.id === parseInt(id));
                  return `${opt?.text || '未知'}: ${amt}分`;
                }).join('，');
              }
              return `<tr><td>${v.display_name}</td><td>${voteText}</td><td>${new Date(v.created_at).toLocaleString('zh-CN')}</td></tr>`;
            }).join('')}
          </table>
        </div>
      `;
    }

    container.innerHTML = `
      <h2 style="font-size: 22px; margin-bottom: 16px;">${data.poll.title} - 投票结果</h2>
      
      <div class="progress-section">
        <h4>参与进度</h4>
        <div class="progress-bar-container">
          <div class="progress-bar" style="width: ${data.progress.participation_rate}%"></div>
        </div>
        <div class="progress-stats">
          <span>已投票：${data.progress.total_voted}人</span>
          <span>参与率：${data.progress.participation_rate}%</span>
          <span>弃权：${data.progress.total_abstain}人</span>
          <span>未投票：${data.progress.not_voted}人</span>
        </div>
      </div>

      ${supermajorityHtml}

      <div class="chart-container">
        <div class="chart-title">📊 结果排名</div>
        <div class="bar-chart">
          ${results.results.map((r, i) => {
            const width = maxScore > 0 ? (r.score / maxScore) * 100 : 0;
            const isWinner = i === 0;
            return `
              <div class="bar-item">
                <div class="bar-label">${r.text}</div>
                <div class="bar-wrapper">
                  <div class="bar-fill ${isWinner ? 'winner' : ''}" style="width: ${width}%">
                    ${width > 20 ? `<span class="bar-fill-text">${r.score}${r.percentage !== undefined ? ` (${r.percentage}%)` : ''}</span>` : ''}
                  </div>
                </div>
                <div class="bar-value">${r.score}${r.percentage !== undefined ? ` (${r.percentage}%)` : ''}</div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      ${pieChartHtml}

      <div class="chart-container">
        <div class="chart-title">🏆 排名榜</div>
        <div class="ranking-list">
          ${results.results.map((r, i) => {
            let rankClass = '';
            if (i === 0) rankClass = 'gold';
            else if (i === 1) rankClass = 'silver';
            else if (i === 2) rankClass = 'bronze';
            return `
              <div class="ranking-item">
                <div class="ranking-number ${rankClass}">${i + 1}</div>
                <div class="ranking-text">${r.text}</div>
                <div class="ranking-score">${r.score}${r.percentage !== undefined ? `分 (${r.percentage}%)` : '分'}</div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      ${analysisHtml}

      ${votesTableHtml}

      ${data.is_anonymous ? '<p style="text-align: center; color: #999; margin-top: 20px;">🕶️ 此投票为匿名投票，不显示个人投票记录</p>' : ''}
    `;
  },

  async exportResults() {
    try {
      const res = await this.request(`/polls/${this.currentPollId}/export`);
      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `poll-${this.currentPollId}-results.html`;
        a.click();
        URL.revokeObjectURL(url);
        this.showToast('导出成功', 'success');
      } else {
        const data = await res.json();
        this.showToast(data.error || '导出失败', 'error');
      }
    } catch (err) {
      this.showToast('网络错误', 'error');
    }
  },

  async nextRound() {
    if (!confirm('确定要开始下一轮投票吗？当前轮次最低的选项将被淘汰。')) return;

    try {
      const res = await this.request(`/polls/${this.currentPollId}/next-round`, {
        method: 'POST'
      });

      if (res.ok) {
        const data = await res.json();
        this.showToast(data.message, 'success');
        this.loadPollDetail();
        this.loadPolls();
      } else {
        const data = await res.json();
        this.showToast(data.error || '操作失败', 'error');
      }
    } catch (err) {
      this.showToast('网络错误', 'error');
    }
  },

  async endPoll() {
    if (!confirm('确定要结束此投票吗？结束后不可再投票。')) return;

    try {
      const res = await this.request(`/polls/${this.currentPollId}/end`, {
        method: 'POST'
      });

      if (res.ok) {
        this.showToast('投票已结束', 'success');
        this.loadPollDetail();
        this.loadPolls();
      } else {
        const data = await res.json();
        this.showToast(data.error || '操作失败', 'error');
      }
    } catch (err) {
      this.showToast('网络错误', 'error');
    }
  },

  async viewAuditLog() {
    try {
      const res = await this.request(`/polls/${this.currentPollId}/audit-log`);
      const logs = await res.json();
      
      let logsHtml = logs.length === 0 
        ? '<p style="color: #999; text-align: center;">暂无审计记录</p>'
        : `<div class="audit-log-list">
            ${logs.map(log => `
              <div class="audit-log-item">
                <div class="audit-log-time">${new Date(log.created_at).toLocaleString('zh-CN')}</div>
                <div class="audit-log-action">${log.display_name} - ${log.action}</div>
                ${log.details ? `<div class="audit-log-details">${JSON.stringify(log.details)}</div>` : ''}
              </div>
            `).join('')}
          </div>`;

      const popup = window.open('', '审计日志', 'width=600,height=500');
      popup.document.write(`
        <html><head><title>审计日志</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; }
          .log-item { padding: 12px; border-bottom: 1px solid #eee; margin-bottom: 8px; }
          .time { color: #999; font-size: 12px; }
          .action { font-weight: bold; margin: 4px 0; }
          .details { color: #666; font-size: 13px; }
        </style></head><body>
        <h2>📋 审计日志</h2>
        ${logsHtml}
        </body></html>
      `);
    } catch (err) {
      this.showToast('加载失败', 'error');
    }
  },

  initCreateForm() {
    this.optionCount = 2;
    this.renderOptions();
    this.loadUsersForInvite();
  },

  renderOptions() {
    const container = document.getElementById('options-container');
    let html = '';
    for (let i = 0; i < this.optionCount; i++) {
      html += `
        <div class="option-item">
          <input type="text" id="option-${i}" placeholder="选项 ${i + 1}" value="${i === 0 ? '选项A' : i === 1 ? '选项B' : ''}">
          ${this.optionCount > 2 ? `<button type="button" class="remove-option-btn" onclick="app.removeOption(${i})">×</button>` : ''}
        </div>
      `;
    }
    container.innerHTML = html;
  },

  addOption() {
    if (this.optionCount >= 10) {
      this.showToast('最多10个选项', 'error');
      return;
    }
    this.optionCount++;
    this.renderOptions();
  },

  removeOption(index) {
    if (this.optionCount <= 2) return;
    
    const inputs = [];
    for (let i = 0; i < this.optionCount; i++) {
      const input = document.getElementById(`option-${i}`);
      if (i !== index) {
        inputs.push(input?.value || '');
      }
    }
    
    this.optionCount--;
    this.renderOptions();
    
    for (let i = 0; i < this.optionCount; i++) {
      const input = document.getElementById(`option-${i}`);
      if (input && inputs[i]) {
        input.value = inputs[i];
      }
    }
  },

  async loadUsersForInvite() {
    try {
      const res = await this.request('/users');
      this.allUsers = await res.json();
      this.renderUserCheckboxes();
    } catch (err) {
      console.error('加载用户失败', err);
    }
  },

  renderUserCheckboxes() {
    const container = document.getElementById('users-checkbox-list');
    container.innerHTML = this.allUsers
      .filter(u => u.id !== this.user.id)
      .map(user => `
        <label class="user-checkbox-item">
          <input type="checkbox" value="${user.id}" onchange="app.toggleUserCheckbox(this)">
          <span>${user.display_name || user.username}</span>
        </label>
      `).join('');
  },

  toggleUserCheckbox(checkbox) {
    const item = checkbox.closest('.user-checkbox-item');
    item.classList.toggle('selected', checkbox.checked);
  },

  async handleCreatePoll(e) {
    e.preventDefault();

    const title = document.getElementById('poll-title').value.trim();
    const description = document.getElementById('poll-description').value.trim();
    const type = document.querySelector('input[name="poll-type"]:checked')?.value;
    const deadline = document.getElementById('poll-deadline').value;
    const isAnonymous = document.getElementById('poll-anonymous').checked;
    const allowAbstain = document.getElementById('poll-abstain').checked;
    const supermajority = document.getElementById('poll-supermajority').checked;
    const weighted = document.getElementById('poll-weighted').checked;

    const options = [];
    for (let i = 0; i < this.optionCount; i++) {
      const input = document.getElementById(`option-${i}`);
      const val = input?.value.trim();
      if (val) options.push(val);
    }

    const invitedUsers = Array.from(document.querySelectorAll('#users-checkbox-list input:checked'))
      .map(cb => parseInt(cb.value));

    if (!title) {
      this.showToast('请输入标题', 'error');
      return;
    }
    if (options.length < 2) {
      this.showToast('至少需要2个选项', 'error');
      return;
    }

    try {
      const res = await this.request('/polls', {
        method: 'POST',
        body: JSON.stringify({
          title,
          description,
          type,
          options,
          deadline: deadline || null,
          is_anonymous: isAnonymous,
          allow_abstain: allowAbstain,
          require_supermajority: supermajority,
          weighted_voting: weighted,
          total_rounds: 1,
          invited_users: invitedUsers
        })
      });

      if (res.ok) {
        const data = await res.json();
        this.showToast('投票创建成功', 'success');
        this.navigate('home');
      } else {
        const data = await res.json();
        this.showToast(data.error || '创建失败', 'error');
      }
    } catch (err) {
      this.showToast('网络错误', 'error');
    }
  },

  showToast(message, type = '') {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.className = `toast ${type}`;
    toast.classList.remove('hidden');
    
    setTimeout(() => {
      toast.classList.add('hidden');
    }, 3000);
  }
};

document.addEventListener('DOMContentLoaded', () => {
  app.init();
});
