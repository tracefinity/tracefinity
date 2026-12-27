const assert = require('node:assert/strict');
const test = require('node:test');

const flagScopeRetriage = require('./scope-retriage');

function canonicalIssue(overrides = {}) {
  return {
    number: 72,
    state: 'closed',
    locked: false,
    labels: [{ name: 'scope:out-of-scope' }],
    ...overrides,
  };
}

async function runHandler(eventName, payload) {
  const calls = [];
  const github = {
    rest: {
      issues: {
        addLabels: async (input) => calls.push(input),
      },
    },
  };
  const context = {
    eventName,
    payload,
    repo: { owner: 'tracefinity', repo: 'tracefinity' },
  };

  await flagScopeRetriage({ github, context });
  return calls;
}

test('a new comment on a closed canonical scope request flags it for re-triage', async () => {
  const calls = await runHandler('issue_comment', {
    action: 'created',
    issue: canonicalIssue(),
    comment: { author_association: 'NONE' },
    sender: { login: 'community-member', type: 'User' },
  });

  assert.deepEqual(calls, [
    {
      owner: 'tracefinity',
      repo: 'tracefinity',
      issue_number: 72,
      labels: ['status:needs-retriage'],
    },
  ]);
});

test('non-maintainer comments flag a closed canonical scope request', async (t) => {
  for (const association of ['CONTRIBUTOR', 'FIRST_TIME_CONTRIBUTOR', 'FIRST_TIMER']) {
    await t.test(association, async () => {
      const calls = await runHandler('issue_comment', {
        action: 'created',
        issue: canonicalIssue(),
        comment: { author_association: association },
        sender: { login: 'contributor', type: 'User' },
      });

      assert.deepEqual(calls, [
        {
          owner: 'tracefinity',
          repo: 'tracefinity',
          issue_number: 72,
          labels: ['status:needs-retriage'],
        },
      ]);
    });
  }
});

test('maintainer comments on a closed canonical scope request are ignored', async (t) => {
  for (const association of ['OWNER', 'MEMBER', 'COLLABORATOR']) {
    await t.test(association, async () => {
      const calls = await runHandler('issue_comment', {
        action: 'created',
        issue: canonicalIssue(),
        comment: { author_association: association },
        sender: { login: 'maintainer', type: 'User' },
      });

      assert.deepEqual(calls, []);
    });
  }
});

test('reopening a canonical scope request flags it for re-triage', async () => {
  const calls = await runHandler('issues', {
    action: 'reopened',
    issue: canonicalIssue({ state: 'open' }),
    sender: { login: 'community-member', type: 'User' },
  });

  assert.deepEqual(calls, [
    {
      owner: 'tracefinity',
      repo: 'tracefinity',
      issue_number: 72,
      labels: ['status:needs-retriage'],
    },
  ]);
});

test('a maintainer reopening their own canonical request still flags it', async () => {
  const calls = await runHandler('issues', {
    action: 'reopened',
    issue: canonicalIssue({
      state: 'open',
      user: { login: 'maintainer', type: 'User' },
      author_association: 'MEMBER',
    }),
    sender: { login: 'maintainer', type: 'User' },
  });

  assert.deepEqual(calls, [
    {
      owner: 'tracefinity',
      repo: 'tracefinity',
      issue_number: 72,
      labels: ['status:needs-retriage'],
    },
  ]);
});

test('bot-authored events are ignored', async () => {
  const calls = await runHandler('issue_comment', {
    action: 'created',
    issue: canonicalIssue(),
    comment: { author_association: 'NONE' },
    sender: { login: 'github-actions[bot]', type: 'Bot' },
  });

  assert.deepEqual(calls, []);
});

test('pull request comments are ignored', async () => {
  const calls = await runHandler('issue_comment', {
    action: 'created',
    issue: canonicalIssue({ pull_request: { url: 'https://api.github.test/pulls/72' } }),
    comment: { author_association: 'NONE' },
    sender: { login: 'community-member', type: 'User' },
  });

  assert.deepEqual(calls, []);
});

test('comments that are not on unlocked, closed canonical requests are ignored', async (t) => {
  const cases = [
    ['an open request', canonicalIssue({ state: 'open' })],
    ['a locked request', canonicalIssue({ locked: true })],
    ['an issue without a scope verdict', canonicalIssue({ labels: [{ name: 'enhancement' }] })],
  ];

  for (const [name, issue] of cases) {
    await t.test(name, async () => {
      const calls = await runHandler('issue_comment', {
        action: 'created',
        issue,
        comment: { author_association: 'NONE' },
        sender: { login: 'community-member', type: 'User' },
      });

      assert.deepEqual(calls, []);
    });
  }
});

test('reopening an issue without a scope verdict is ignored', async () => {
  const calls = await runHandler('issues', {
    action: 'reopened',
    issue: canonicalIssue({
      state: 'open',
      labels: [{ name: 'enhancement' }],
    }),
    sender: { login: 'community-member', type: 'User' },
  });

  assert.deepEqual(calls, []);
});
