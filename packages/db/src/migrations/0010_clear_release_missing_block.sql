-- releaseFromEvent 曾只接受字符串，而 Sentry 事件返回的是 release 对象，
-- 导致带 release 的问题被误标 release_missing。清除这批假阴性，由 sweep 重新判定。
UPDATE issues
   SET autofix_blocked = NULL, autofix_blocked_at = NULL
 WHERE autofix_blocked = 'release_missing';
