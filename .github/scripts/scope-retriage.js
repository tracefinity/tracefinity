const SCOPE_LABELS = new Set([
  'scope:in-scope',
  'scope:needs-decision',
  'scope:out-of-scope',
]);

// maintainers' comments are not new interest; "close with comment" delivers
// its comment with the issue already closed
const MAINTAINER_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

function isCanonicalScopeRequest(issue) {
  return (
    !issue.pull_request &&
    issue.labels.some((label) => SCOPE_LABELS.has(label.name))
  );
}

module.exports = async function flagScopeRetriage({ github, context }) {
  const { payload } = context;
  const isClosedComment =
    context.eventName === 'issue_comment' &&
    payload.action === 'created' &&
    payload.issue.state === 'closed' &&
    !payload.issue.locked &&
    !MAINTAINER_ASSOCIATIONS.has(payload.comment.author_association);
  // a reopening carries no association for its sender to filter maintainers by
  const isReopening =
    context.eventName === 'issues' && payload.action === 'reopened';

  if (
    payload.sender.type === 'Bot' ||
    (!isClosedComment && !isReopening) ||
    !isCanonicalScopeRequest(payload.issue)
  ) {
    return;
  }

  await github.rest.issues.addLabels({
    ...context.repo,
    issue_number: payload.issue.number,
    labels: ['status:needs-retriage'],
  });
};
