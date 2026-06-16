function calculatePlurality(votes, options) {
  const results = {};
  options.forEach(opt => { results[opt.id] = 0; });

  votes.forEach(vote => {
    if (vote.is_abstain) return;
    const voteData = JSON.parse(vote.vote_data);
    if (voteData.option_id && results.hasOwnProperty(voteData.option_id)) {
      results[voteData.option_id] += vote.weight || 1;
    }
  });

  const sorted = Object.entries(results)
    .map(([id, score]) => ({ option_id: parseInt(id), score, text: options.find(o => o.id === parseInt(id))?.text }))
    .sort((a, b) => b.score - a.score);

  return {
    type: 'plurality',
    results: sorted,
    winner: sorted[0]?.option_id,
    totalVotes: votes.filter(v => !v.is_abstain).length
  };
}

function calculateApproval(votes, options) {
  const results = {};
  options.forEach(opt => { results[opt.id] = 0; });

  votes.forEach(vote => {
    if (vote.is_abstain) return;
    const voteData = JSON.parse(vote.vote_data);
    if (Array.isArray(voteData.option_ids)) {
      voteData.option_ids.forEach(optId => {
        if (results.hasOwnProperty(optId)) {
          results[optId] += vote.weight || 1;
        }
      });
    }
  });

  const sorted = Object.entries(results)
    .map(([id, score]) => ({ option_id: parseInt(id), score, text: options.find(o => o.id === parseInt(id))?.text }))
    .sort((a, b) => b.score - a.score);

  return {
    type: 'approval',
    results: sorted,
    winner: sorted[0]?.option_id,
    totalVotes: votes.filter(v => !v.is_abstain).length
  };
}

function calculateBorda(votes, options) {
  const n = options.length;
  const results = {};
  options.forEach(opt => { results[opt.id] = 0; });

  votes.forEach(vote => {
    if (vote.is_abstain) return;
    const voteData = JSON.parse(vote.vote_data);
    if (Array.isArray(voteData.ranking)) {
      voteData.ranking.forEach((optId, index) => {
        if (results.hasOwnProperty(optId)) {
          const points = (n - 1 - index) * (vote.weight || 1);
          results[optId] += points;
        }
      });
    }
  });

  const sorted = Object.entries(results)
    .map(([id, score]) => ({ option_id: parseInt(id), score, text: options.find(o => o.id === parseInt(id))?.text }))
    .sort((a, b) => b.score - a.score);

  return {
    type: 'borda',
    results: sorted,
    winner: sorted[0]?.option_id,
    totalVotes: votes.filter(v => !v.is_abstain).length
  };
}

function calculateScore(votes, options) {
  const totals = {};
  const counts = {};
  options.forEach(opt => {
    totals[opt.id] = 0;
    counts[opt.id] = 0;
  });

  votes.forEach(vote => {
    if (vote.is_abstain) return;
    const voteData = JSON.parse(vote.vote_data);
    if (voteData.scores) {
      Object.entries(voteData.scores).forEach(([optId, score]) => {
        const id = parseInt(optId);
        if (totals.hasOwnProperty(id)) {
          totals[id] += score * (vote.weight || 1);
          counts[id] += vote.weight || 1;
        }
      });
    }
  });

  const results = options.map(opt => ({
    option_id: opt.id,
    score: counts[opt.id] > 0 ? +(totals[opt.id] / counts[opt.id]).toFixed(2) : 0,
    total_score: totals[opt.id],
    voter_count: counts[opt.id],
    text: opt.text
  })).sort((a, b) => b.score - a.score);

  return {
    type: 'score',
    results,
    winner: results[0]?.option_id,
    totalVotes: votes.filter(v => !v.is_abstain).length
  };
}

function calculateWeightedAllocation(votes, options) {
  const results = {};
  options.forEach(opt => { results[opt.id] = 0; });

  votes.forEach(vote => {
    if (vote.is_abstain) return;
    const voteData = JSON.parse(vote.vote_data);
    if (voteData.allocations) {
      Object.entries(voteData.allocations).forEach(([optId, amount]) => {
        const id = parseInt(optId);
        if (results.hasOwnProperty(id)) {
          results[id] += amount * (vote.weight || 1);
        }
      });
    }
  });

  const totalAllocated = Object.values(results).reduce((a, b) => a + b, 0);
  const sorted = Object.entries(results)
    .map(([id, score]) => ({
      option_id: parseInt(id),
      score: +score.toFixed(2),
      percentage: totalAllocated > 0 ? +((score / totalAllocated) * 100).toFixed(2) : 0,
      text: options.find(o => o.id === parseInt(id))?.text
    }))
    .sort((a, b) => b.score - a.score);

  return {
    type: 'weighted_allocation',
    results: sorted,
    winner: sorted[0]?.option_id,
    totalVotes: votes.filter(v => !v.is_abstain).length,
    totalAllocated: +totalAllocated.toFixed(2)
  };
}

function calculateResults(pollType, votes, options) {
  const activeOptions = options.filter(o => !o.eliminated);
  
  switch (pollType) {
    case 'single':
      return calculatePlurality(votes, activeOptions);
    case 'multiple':
      return calculateApproval(votes, activeOptions);
    case 'ranked':
      return calculateBorda(votes, activeOptions);
    case 'score':
      return calculateScore(votes, activeOptions);
    case 'weighted':
      return calculateWeightedAllocation(votes, activeOptions);
    default:
      return { type: pollType, results: [], winner: null, totalVotes: 0 };
  }
}

function findCondorcetWinner(votes, options) {
  const optionIds = options.map(o => o.id);
  const pairWins = {};
  
  optionIds.forEach(a => {
    pairWins[a] = {};
    optionIds.forEach(b => {
      if (a !== b) pairWins[a][b] = 0;
    });
  });

  votes.forEach(vote => {
    if (vote.is_abstain) return;
    const voteData = JSON.parse(vote.vote_data);
    const ranking = voteData.ranking || [];
    
    for (let i = 0; i < ranking.length; i++) {
      for (let j = i + 1; j < ranking.length; j++) {
        const a = ranking[i];
        const b = ranking[j];
        if (pairWins[a] && pairWins[a][b] !== undefined) {
          pairWins[a][b] += vote.weight || 1;
        }
      }
    }

    if (voteData.option_id) {
      optionIds.forEach(b => {
        if (b !== voteData.option_id) {
          pairWins[voteData.option_id][b] += vote.weight || 1;
        }
      });
    }
  });

  let condorcetWinner = null;
  for (const a of optionIds) {
    let beatsAll = true;
    for (const b of optionIds) {
      if (a === b) continue;
      const aVotes = pairWins[a][b] || 0;
      const bVotes = pairWins[b][a] || 0;
      if (aVotes <= bVotes) {
        beatsAll = false;
        break;
      }
    }
    if (beatsAll) {
      condorcetWinner = a;
      break;
    }
  }

  const pairwiseMatrix = {};
  optionIds.forEach(a => {
    pairwiseMatrix[a] = {};
    optionIds.forEach(b => {
      pairwiseMatrix[a][b] = pairWins[a][b] || 0;
    });
  });

  return {
    hasWinner: condorcetWinner !== null,
    winner: condorcetWinner,
    winnerText: condorcetWinner ? options.find(o => o.id === condorcetWinner)?.text : null,
    pairwiseMatrix
  };
}

function findSmithSet(votes, options) {
  const optionIds = options.map(o => o.id);
  const condorcet = findCondorcetWinner(votes, options);
  const matrix = condorcet.pairwiseMatrix;

  const beats = (a, b) => (matrix[a][b] || 0) > (matrix[b][a] || 0);

  let smithSet = [...optionIds];
  let changed = true;

  while (changed) {
    changed = false;
    for (let i = smithSet.length - 1; i >= 0; i--) {
      const candidate = smithSet[i];
      const others = smithSet.filter(x => x !== candidate);
      
      const beatsAllOthers = others.every(other => beats(candidate, other));
      const losesToAllOthers = others.every(other => beats(other, candidate));
      
      if (!beatsAllOthers && losesToAllOthers && smithSet.length > 1) {
        smithSet.splice(i, 1);
        changed = true;
      }
    }
  }

  return {
    smithSet,
    smithSetTexts: smithSet.map(id => options.find(o => o.id === id)?.text),
    size: smithSet.length
  };
}

function analyzeStability(votes, options, pollType) {
  const baseResults = calculateResults(pollType, votes, options);
  const baseWinner = baseResults.winner;
  
  const analyses = [];
  let canChange = false;

  votes.forEach((vote, voterIndex) => {
    if (vote.is_abstain) return;
    
    const modifiedVotes = votes.filter((_, i) => i !== voterIndex);
    const modifiedResults = calculateResults(pollType, modifiedVotes, options);
    
    const resultChanges = modifiedResults.winner !== baseWinner;
    if (resultChanges) canChange = true;

    analyses.push({
      voter_id: vote.user_id,
      original_winner: baseWinner,
      modified_winner: modifiedResults.winner,
      changes_result: resultChanges,
      pivotal: resultChanges
    });
  });

  const pivotalVoters = analyses.filter(a => a.pivotal).map(a => a.voter_id);

  return {
    stable: !canChange,
    canChange,
    pivotalVoterCount: pivotalVoters.length,
    pivotalVoters,
    totalVoters: votes.filter(v => !v.is_abstain).length
  };
}

function checkSupermajority(results, totalVotes, threshold = 2/3) {
  if (results.length === 0) return { passed: false, threshold: threshold };
  
  const winner = results[0];
  const yesVotes = winner.score;
  const required = Math.ceil(totalVotes * threshold);
  
  return {
    passed: yesVotes >= required,
    threshold: threshold,
    yesVotes,
    required,
    totalVotes,
    percentage: totalVotes > 0 ? +((yesVotes / totalVotes) * 100).toFixed(2) : 0
  };
}

module.exports = {
  calculateResults,
  calculatePlurality,
  calculateApproval,
  calculateBorda,
  calculateScore,
  calculateWeightedAllocation,
  findCondorcetWinner,
  findSmithSet,
  analyzeStability,
  checkSupermajority
};
