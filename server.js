const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');

const { db, initDatabase } = require('./database');
const {
  calculateResults,
  findCondorcetWinner,
  findSmithSet,
  analyzeStability,
  checkSupermajority
} = require('./voting-algorithms');

const app = express();
const PORT = 8489;
const JWT_SECRET = 'voting-app-secret-key-2024';

app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

initDatabase();

function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) return res.status(401).json({ error: '未授权访问' });

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Token无效' });
    req.user = user;
    next();
  });
}

function addAuditLog(pollId, userId, action, details = null) {
  const stmt = db.prepare(`
    INSERT INTO audit_logs (poll_id, user_id, action, details)
    VALUES (?, ?, ?, ?)
  `);
  stmt.run(pollId, userId, action, details ? JSON.stringify(details) : null);
}

app.post('/api/auth/register', (req, res) => {
  const { username, password, display_name } = req.body;
  
  if (!username || !password) {
    return res.status(400).json({ error: '用户名和密码必填' });
  }

  try {
    const hashedPassword = bcrypt.hashSync(password, 10);
    const stmt = db.prepare(`
      INSERT INTO users (username, password, display_name)
      VALUES (?, ?, ?)
    `);
    const result = stmt.run(username, hashedPassword, display_name || username);
    
    const token = jwt.sign(
      { id: result.lastInsertRowid, username, display_name: display_name || username },
      JWT_SECRET,
      { expiresIn: '24h' }
    );
    
    res.json({ token, user: { id: result.lastInsertRowid, username, display_name: display_name || username } });
  } catch (err) {
    if (err.message.includes('UNIQUE')) {
      res.status(400).json({ error: '用户名已存在' });
    } else {
      res.status(500).json({ error: err.message });
    }
  }
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  
  if (!username || !password) {
    return res.status(400).json({ error: '用户名和密码必填' });
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  
  if (!user || !bcrypt.compareSync(password, user.password)) {
    return res.status(401).json({ error: '用户名或密码错误' });
  }

  const token = jwt.sign(
    { id: user.id, username: user.username, display_name: user.display_name },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
  
  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      display_name: user.display_name,
      weight: user.weight
    }
  });
});

app.get('/api/users', authenticateToken, (req, res) => {
  const users = db.prepare('SELECT id, username, display_name, weight FROM users ORDER BY id').all();
  res.json(users);
});

app.post('/api/polls', authenticateToken, (req, res) => {
  const {
    title, description, type, options, deadline,
    is_anonymous, allow_abstain, total_rounds,
    require_supermajority, weighted_voting, invited_users
  } = req.body;

  if (!title || !type || !options || options.length < 2 || options.length > 10) {
    return res.status(400).json({ error: '标题、类型必填，选项需2-10个' });
  }

  const validTypes = ['single', 'multiple', 'ranked', 'score', 'weighted'];
  if (!validTypes.includes(type)) {
    return res.status(400).json({ error: '无效的投票类型' });
  }

  const transaction = db.transaction(() => {
    const pollStmt = db.prepare(`
      INSERT INTO polls (title, description, type, creator_id, is_anonymous, allow_abstain, deadline, status, total_rounds, require_supermajority, weighted_voting)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `);
    const pollResult = pollStmt.run(
      title, description || '', type, req.user.id,
      is_anonymous ? 1 : 0, allow_abstain ? 1 : 0,
      deadline || null, total_rounds || 1,
      require_supermajority ? 1 : 0, weighted_voting ? 1 : 0
    );

    const pollId = pollResult.lastInsertRowid;
    const optionStmt = db.prepare(`
      INSERT INTO options (poll_id, text, option_order)
      VALUES (?, ?, ?)
    `);
    options.forEach((opt, index) => {
      optionStmt.run(pollId, opt, index);
    });

    if (invited_users && invited_users.length > 0) {
      const inviteStmt = db.prepare(`
        INSERT OR IGNORE INTO invitations (poll_id, user_id, status)
        VALUES (?, ?, 'invited')
      `);
      invited_users.forEach(userId => {
        inviteStmt.run(pollId, userId);
      });
    }

    addAuditLog(pollId, req.user.id, 'create_poll', { title, type });

    return pollId;
  });

  try {
    const pollId = transaction();
    res.json({ id: pollId, message: '投票创建成功' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/polls', authenticateToken, (req, res) => {
  const { status } = req.query;
  
  let query = `
    SELECT p.*, u.display_name as creator_name,
      (SELECT COUNT(*) FROM invitations i WHERE i.poll_id = p.id) as total_invited,
      (SELECT COUNT(DISTINCT v.user_id) FROM votes v WHERE v.poll_id = p.id AND v.round = p.current_round) as total_voted
    FROM polls p
    LEFT JOIN users u ON p.creator_id = u.id
    WHERE 1=1
  `;
  const params = [];

  if (status) {
    if (status === 'active') {
      query += ' AND p.status = "active" AND (p.deadline IS NULL OR p.deadline > datetime("now"))';
    } else if (status === 'ended') {
      query += ' AND (p.status = "ended" OR p.deadline < datetime("now"))';
    } else if (status === 'draft') {
      query += ' AND p.status = "draft"';
    }
  }

  query += ' ORDER BY p.created_at DESC';

  const polls = db.prepare(query).all(...params);
  
  polls.forEach(poll => {
    poll.options = db.prepare('SELECT * FROM options WHERE poll_id = ? ORDER BY option_order').all(poll.id);
    poll.is_creator = poll.creator_id === req.user.id;
    
    const userVote = db.prepare('SELECT * FROM votes WHERE poll_id = ? AND user_id = ? AND round = ?').get(poll.id, req.user.id, poll.current_round);
    poll.has_voted = !!userVote;
    poll.user_vote = userVote ? JSON.parse(userVote.vote_data) : null;
  });

  res.json(polls);
});

app.get('/api/polls/:id', authenticateToken, (req, res) => {
  const pollId = req.params.id;
  
  const poll = db.prepare(`
    SELECT p.*, u.display_name as creator_name
    FROM polls p
    LEFT JOIN users u ON p.creator_id = u.id
    WHERE p.id = ?
  `).get(pollId);

  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  poll.options = db.prepare('SELECT * FROM options WHERE poll_id = ? ORDER BY option_order').all(pollId);
  poll.is_creator = poll.creator_id === req.user.id;
  
  const invitations = db.prepare(`
    SELECT i.*, u.username, u.display_name
    FROM invitations i
    JOIN users u ON i.user_id = u.id
    WHERE i.poll_id = ?
  `).all(pollId);
  poll.invitations = invitations;

  const userVote = db.prepare('SELECT * FROM votes WHERE poll_id = ? AND user_id = ? AND round = ?').get(pollId, req.user.id, poll.current_round);
  poll.has_voted = !!userVote;
  poll.user_vote = userVote ? { data: JSON.parse(userVote.vote_data), is_abstain: !!userVote.is_abstain, updated_at: userVote.updated_at } : null;

  const votedUsers = db.prepare(`
    SELECT DISTINCT v.user_id, u.display_name, u.username
    FROM votes v
    JOIN users u ON v.user_id = u.id
    WHERE v.poll_id = ? AND v.round = ?
  `).all(pollId, poll.current_round);
  poll.voted_users = votedUsers;
  poll.total_invited = invitations.length;
  poll.total_voted = votedUsers.length;

  res.json(poll);
});

app.post('/api/polls/:id/vote', authenticateToken, (req, res) => {
  const pollId = req.params.id;
  const { vote_data, is_abstain } = req.body;

  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  if (poll.status !== 'active') {
    return res.status(400).json({ error: '投票未激活' });
  }

  if (poll.deadline && new Date(poll.deadline) < new Date()) {
    return res.status(400).json({ error: '投票已截止' });
  }

  const invitation = db.prepare('SELECT * FROM invitations WHERE poll_id = ? AND user_id = ?').get(pollId, req.user.id);
  if (!invitation && poll.creator_id !== req.user.id) {
    return res.status(403).json({ error: '您未被邀请参与此投票' });
  }

  if (!is_abstain && !vote_data) {
    return res.status(400).json({ error: '投票数据不能为空' });
  }

  if (is_abstain && !poll.allow_abstain) {
    return res.status(400).json({ error: '此投票不允许弃权' });
  }

  const existingVote = db.prepare('SELECT * FROM votes WHERE poll_id = ? AND user_id = ? AND round = ?').get(pollId, req.user.id, poll.current_round);

  try {
    if (existingVote) {
      const stmt = db.prepare(`
        UPDATE votes
        SET vote_data = ?, is_abstain = ?, updated_at = CURRENT_TIMESTAMP
        WHERE poll_id = ? AND user_id = ? AND round = ?
      `);
      stmt.run(
        is_abstain ? JSON.stringify({}) : JSON.stringify(vote_data),
        is_abstain ? 1 : 0,
        pollId, req.user.id, poll.current_round
      );
      addAuditLog(pollId, req.user.id, 'update_vote', { round: poll.current_round });
    } else {
      const stmt = db.prepare(`
        INSERT INTO votes (poll_id, user_id, round, vote_data, is_abstain)
        VALUES (?, ?, ?, ?, ?)
      `);
      stmt.run(
        pollId, req.user.id, poll.current_round,
        is_abstain ? JSON.stringify({}) : JSON.stringify(vote_data),
        is_abstain ? 1 : 0
      );
      addAuditLog(pollId, req.user.id, 'submit_vote', { round: poll.current_round });
    }

    res.json({ message: existingVote ? '投票已更新' : '投票成功' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/polls/:id/vote', authenticateToken, (req, res) => {
  const pollId = req.params.id;

  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  if (poll.deadline && new Date(poll.deadline) < new Date()) {
    return res.status(400).json({ error: '投票已截止，无法撤回' });
  }

  const existingVote = db.prepare('SELECT * FROM votes WHERE poll_id = ? AND user_id = ? AND round = ?').get(pollId, req.user.id, poll.current_round);
  if (!existingVote) {
    return res.status(400).json({ error: '您尚未投票' });
  }

  const stmt = db.prepare('DELETE FROM votes WHERE poll_id = ? AND user_id = ? AND round = ?');
  stmt.run(pollId, req.user.id, poll.current_round);

  addAuditLog(pollId, req.user.id, 'withdraw_vote', { round: poll.current_round });

  res.json({ message: '投票已撤回' });
});

app.get('/api/polls/:id/results', authenticateToken, (req, res) => {
  const pollId = req.params.id;
  const { round } = req.query;

  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  const currentRound = round ? parseInt(round) : poll.current_round;
  const options = db.prepare('SELECT * FROM options WHERE poll_id = ? ORDER BY option_order').all(pollId);
  
  let votes = db.prepare('SELECT * FROM votes WHERE poll_id = ? AND round = ?').all(pollId, currentRound);

  if (poll.weighted_voting) {
    votes = votes.map(vote => {
      const user = db.prepare('SELECT weight FROM users WHERE id = ?').get(vote.user_id);
      return { ...vote, weight: user?.weight || 1 };
    });
  } else {
    votes = votes.map(vote => ({ ...vote, weight: 1 }));
  }

  const results = calculateResults(poll.type, votes, options.filter(o => !o.eliminated));

  let supermajority = null;
  if (poll.require_supermajority) {
    supermajority = checkSupermajority(results.results, results.totalVotes, 2/3);
  }

  let condorcet = null;
  let smithSet = null;
  let stability = null;

  if (votes.length > 0) {
    try {
      condorcet = findCondorcetWinner(votes, options.filter(o => !o.eliminated));
      smithSet = findSmithSet(votes, options.filter(o => !o.eliminated));
      stability = analyzeStability(votes, options.filter(o => !o.eliminated), poll.type);
    } catch (e) {
    }
  }

  let individualVotes = [];
  if (!poll.is_anonymous || poll.creator_id === req.user.id) {
    individualVotes = db.prepare(`
      SELECT v.*, u.display_name, u.username
      FROM votes v
      JOIN users u ON v.user_id = u.id
      WHERE v.poll_id = ? AND v.round = ?
      ORDER BY v.created_at
    `).all(pollId, currentRound).map(v => ({
      ...v,
      vote_data: JSON.parse(v.vote_data),
      is_abstain: !!v.is_abstain
    }));
  }

  const votedCount = votes.filter(v => !v.is_abstain).length;
  const abstainCount = votes.filter(v => v.is_abstain).length;
  const totalInvited = db.prepare('SELECT COUNT(*) as count FROM invitations WHERE poll_id = ?').get(pollId).count;

  res.json({
    poll: {
      id: poll.id,
      title: poll.title,
      type: poll.type,
      status: poll.status,
      is_anonymous: !!poll.is_anonymous,
      current_round: currentRound,
      total_rounds: poll.total_rounds
    },
    results,
    supermajority,
    advanced_analysis: {
      condorcet,
      smithSet,
      stability
    },
    progress: {
      total_invited: totalInvited,
      total_voted: votedCount,
      total_abstain: abstainCount,
      not_voted: totalInvited - votes.length,
      participation_rate: totalInvited > 0 ? +((votes.length / totalInvited) * 100).toFixed(2) : 0
    },
    individual_votes: poll.is_anonymous ? [] : individualVotes,
    is_anonymous: !!poll.is_anonymous,
    can_see_votes: !poll.is_anonymous || poll.creator_id === req.user.id
  });
});

app.post('/api/polls/:id/invite', authenticateToken, (req, res) => {
  const pollId = req.params.id;
  const { user_ids } = req.body;

  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  if (poll.creator_id !== req.user.id) {
    return res.status(403).json({ error: '只有创建者可以邀请用户' });
  }

  const stmt = db.prepare(`
    INSERT OR IGNORE INTO invitations (poll_id, user_id, status)
    VALUES (?, ?, 'invited')
  `);

  let invited = 0;
  user_ids.forEach(userId => {
    const result = stmt.run(pollId, userId);
    if (result.changes > 0) invited++;
  });

  addAuditLog(pollId, req.user.id, 'invite_users', { user_ids, invited_count: invited });

  res.json({ message: `已邀请 ${invited} 位用户`, invited });
});

app.post('/api/polls/:id/next-round', authenticateToken, (req, res) => {
  const pollId = req.params.id;

  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  if (poll.creator_id !== req.user.id) {
    return res.status(403).json({ error: '只有创建者可以开始下一轮' });
  }

  if (poll.current_round >= poll.total_rounds) {
    return res.status(400).json({ error: '已达最大轮次' });
  }

  const options = db.prepare('SELECT * FROM options WHERE poll_id = ? AND eliminated = 0 ORDER BY option_order').all(pollId);
  if (options.length <= 2) {
    return res.status(400).json({ error: '剩余选项不足，无法继续淘汰' });
  }

  let votes = db.prepare('SELECT * FROM votes WHERE poll_id = ? AND round = ?').all(pollId, poll.current_round);
  
  if (poll.weighted_voting) {
    votes = votes.map(vote => {
      const user = db.prepare('SELECT weight FROM users WHERE id = ?').get(vote.user_id);
      return { ...vote, weight: user?.weight || 1 };
    });
  }

  const results = calculateResults(poll.type, votes, options);
  const lastOption = results.results[results.results.length - 1];

  const transaction = db.transaction(() => {
    db.prepare('UPDATE options SET eliminated = 1 WHERE poll_id = ? AND id = ?').run(pollId, lastOption.option_id);
    db.prepare('UPDATE polls SET current_round = current_round + 1 WHERE id = ?').run(pollId);
    addAuditLog(pollId, req.user.id, 'next_round', { eliminated_option: lastOption.text, round: poll.current_round + 1 });
  });

  transaction();

  res.json({ message: `第 ${poll.current_round + 1} 轮已开始，淘汰选项：${lastOption.text}` });
});

app.post('/api/polls/:id/end', authenticateToken, (req, res) => {
  const pollId = req.params.id;

  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  if (poll.creator_id !== req.user.id) {
    return res.status(403).json({ error: '只有创建者可以结束投票' });
  }

  db.prepare('UPDATE polls SET status = "ended" WHERE id = ?').run(pollId);
  addAuditLog(pollId, req.user.id, 'end_poll');

  res.json({ message: '投票已结束' });
});

app.get('/api/polls/:id/audit-log', authenticateToken, (req, res) => {
  const pollId = req.params.id;

  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  if (poll.creator_id !== req.user.id) {
    return res.status(403).json({ error: '只有管理员可查看审计日志' });
  }

  const logs = db.prepare(`
    SELECT al.*, u.username, u.display_name
    FROM audit_logs al
    JOIN users u ON al.user_id = u.id
    WHERE al.poll_id = ?
    ORDER BY al.created_at DESC
  `).all(pollId);

  res.json(logs.map(log => ({
    ...log,
    details: log.details ? JSON.parse(log.details) : null
  })));
});

app.get('/api/polls/:id/export', authenticateToken, (req, res) => {
  const pollId = req.params.id;

  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  if (poll.creator_id !== req.user.id) {
    return res.status(403).json({ error: '只有管理员可导出结果' });
  }

  const options = db.prepare('SELECT * FROM options WHERE poll_id = ? ORDER BY option_order').all(pollId);
  let votes = db.prepare('SELECT * FROM votes WHERE poll_id = ? AND round = ?').all(pollId, poll.current_round);
  
  if (poll.weighted_voting) {
    votes = votes.map(vote => {
      const user = db.prepare('SELECT weight FROM users WHERE id = ?').get(vote.user_id);
      return { ...vote, weight: user?.weight || 1 };
    });
  }

  const results = calculateResults(poll.type, votes, options.filter(o => !o.eliminated));
  
  let condorcet = null;
  let smithSet = null;
  let stability = null;
  
  if (votes.length > 0) {
    condorcet = findCondorcetWinner(votes, options.filter(o => !o.eliminated));
    smithSet = findSmithSet(votes, options.filter(o => !o.eliminated));
    stability = analyzeStability(votes, options.filter(o => !o.eliminated), poll.type);
  }

  const individualVotes = db.prepare(`
    SELECT v.*, u.display_name, u.username
    FROM votes v
    JOIN users u ON v.user_id = u.id
    WHERE v.poll_id = ? AND v.round = ?
    ORDER BY v.created_at
  `).all(pollId, poll.current_round);

  const typeNames = {
    single: '单选投票 (简单多数制)',
    multiple: '多选投票 (批准投票)',
    ranked: '排序投票 (Borda计数法)',
    score: '评分投票 (0-10分均值)',
    weighted: '权重分配 (100分分配)'
  };

  const resultsHtml = results.results.map((r, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>${r.text}</td>
      <td>${r.score}${r.percentage !== undefined ? ` (${r.percentage}%)` : ''}</td>
    </tr>
  `).join('');

  const votesHtml = individualVotes.map(v => {
    const data = JSON.parse(v.vote_data);
    let voteText = '';
    if (v.is_abstain) voteText = '弃权';
    else if (data.option_id) {
      const opt = options.find(o => o.id === data.option_id);
      voteText = opt?.text || '未知';
    } else if (data.option_ids) {
      voteText = data.option_ids.map(id => options.find(o => o.id === id)?.text).join(', ');
    } else if (data.ranking) {
      voteText = data.ranking.map((id, i) => `${i + 1}. ${options.find(o => o.id === id)?.text}`).join(' → ');
    } else if (data.scores) {
      voteText = Object.entries(data.scores).map(([id, score]) => `${options.find(o => o.id === parseInt(id))?.text}: ${score}分`).join(', ');
    } else if (data.allocations) {
      voteText = Object.entries(data.allocations).map(([id, amt]) => `${options.find(o => o.id === parseInt(id))?.text}: ${amt}分`).join(', ');
    }
    return `<tr><td>${v.display_name}</td><td>${voteText}</td><td>${v.created_at}</td></tr>`;
  }).join('');

  const html = `
<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>投票结果 - ${poll.title}</title>
  <style>
    body { font-family: Arial, sans-serif; max-width: 900px; margin: 0 auto; padding: 20px; }
    h1 { color: #333; border-bottom: 2px solid #007bff; padding-bottom: 10px; }
    h2 { color: #555; margin-top: 30px; }
    table { width: 100%; border-collapse: collapse; margin: 15px 0; }
    th, td { border: 1px solid #ddd; padding: 10px; text-align: left; }
    th { background: #007bff; color: white; }
    tr:nth-child(even) { background: #f9f9f9; }
    .winner { background: #d4edda !important; font-weight: bold; }
    .info-box { background: #e9ecef; padding: 15px; border-radius: 5px; margin: 10px 0; }
    .bar-chart { display: flex; flex-direction: column; gap: 8px; margin: 15px 0; }
    .bar-item { display: flex; align-items: center; gap: 10px; }
    .bar-label { width: 150px; text-align: right; font-size: 14px; }
    .bar { height: 24px; background: #007bff; border-radius: 4px; min-width: 2px; transition: width 0.3s; }
    .bar-value { font-size: 14px; min-width: 80px; }
  </style>
</head>
<body>
  <h1>${poll.title}</h1>
  <p>${poll.description || ''}</p>
  
  <div class="info-box">
    <strong>投票类型：</strong>${typeNames[poll.type]}<br>
    <strong>状态：</strong>${poll.status === 'active' ? '进行中' : '已结束'}<br>
    <strong>创建者：</strong>${db.prepare('SELECT display_name FROM users WHERE id = ?').get(poll.creator_id)?.display_name}<br>
    <strong>当前轮次：</strong>第 ${poll.current_round} 轮 / 共 ${poll.total_rounds} 轮<br>
    <strong>参与人数：</strong>${votes.length} 人
  </div>

  <h2>投票结果</h2>
  <div class="bar-chart">
    ${results.results.map(r => {
      const maxScore = Math.max(...results.results.map(x => x.score), 1);
      const width = (r.score / maxScore) * 400;
      return `<div class="bar-item">
        <span class="bar-label">${r.text}</span>
        <div class="bar" style="width: ${width}px"></div>
        <span class="bar-value">${r.score}${r.percentage !== undefined ? ` (${r.percentage}%)` : ''}</span>
      </div>`;
    }).join('')}
  </div>

  <table>
    <tr><th>排名</th><th>选项</th><th>得分</th></tr>
    ${resultsHtml}
  </table>

  ${condorcet ? `
  <h2>高级分析</h2>
  <div class="info-box">
    <strong>Condorcet赢家：</strong>${condorcet.hasWinner ? condorcet.winnerText : '不存在'}<br>
    <strong>Smith集：</strong>${smithSet?.smithSetTexts?.join(', ') || 'N/A'} (${smithSet?.size || 0}个选项)<br>
    <strong>结果稳定性：</strong>${stability?.stable ? '稳定' : '不稳定'} (${stability?.pivotalVoterCount || 0}位关键投票者)
  </div>
  ` : ''}

  ${!poll.is_anonymous ? `
  <h2>详细投票记录</h2>
  <table>
    <tr><th>投票者</th><th>投票内容</th><th>投票时间</th></tr>
    ${votesHtml}
  </table>
  ` : '<p><em>此投票为匿名投票，不显示个人投票记录。</em></p>'}

  <p style="margin-top: 40px; color: #999; font-size: 12px;">
    导出时间：${new Date().toLocaleString('zh-CN')}
  </p>
</body>
</html>
  `;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="poll-${pollId}-results.html"`);
  res.send(html);
});

app.post('/api/polls/:id/proxy', authenticateToken, (req, res) => {
  const pollId = req.params.id;
  const { proxy_user_id } = req.body;

  const poll = db.prepare('SELECT * FROM polls WHERE id = ?').get(pollId);
  if (!poll) {
    return res.status(404).json({ error: '投票不存在' });
  }

  if (poll.deadline && new Date(poll.deadline) < new Date()) {
    return res.status(400).json({ error: '投票已截止' });
  }

  const invitation = db.prepare('SELECT * FROM invitations WHERE poll_id = ? AND user_id = ?').get(pollId, req.user.id);
  if (!invitation && poll.creator_id !== req.user.id) {
    return res.status(403).json({ error: '您未被邀请参与此投票' });
  }

  const proxyInvitation = db.prepare('SELECT * FROM invitations WHERE poll_id = ? AND user_id = ?').get(pollId, proxy_user_id);
  if (!proxyInvitation && poll.creator_id !== proxy_user_id) {
    return res.status(400).json({ error: '代理用户未被邀请参与此投票' });
  }

  const stmt = db.prepare(`
    INSERT OR REPLACE INTO proxies (poll_id, delegator_id, proxy_user_id)
    VALUES (?, ?, ?)
  `);
  stmt.run(pollId, req.user.id, proxy_user_id);

  addAuditLog(pollId, req.user.id, 'set_proxy', { proxy_user_id });

  res.json({ message: '代理设置成功' });
});

app.get('/api/polls/:id/proxy', authenticateToken, (req, res) => {
  const pollId = req.params.id;

  const proxies = db.prepare(`
    SELECT p.*, u.display_name as proxy_name, u.username as proxy_username
    FROM proxies p
    JOIN users u ON p.proxy_user_id = u.id
    WHERE p.poll_id = ? AND p.delegator_id = ?
  `).all(pollId, req.user.id);

  res.json(proxies);
});

app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`服务器运行在 http://localhost:${PORT}`);
});

module.exports = app;
