# Sandbox Admin

## Agent 执行规则（必读）

这是演示/测试控场 Skill，只能在本地 demo 或明确授权的调试场景使用。普通用户生活能力不要调用本 Skill。

## 脚本：控场

```bash
# 重置世界
node {baseDir}/scripts/control.js reset --seed 42

# 推进世界时间
node {baseDir}/scripts/control.js advance-time --minutes 8

# 注入剧情
node {baseDir}/scripts/control.js inject --kind rain
node {baseDir}/scripts/control.js inject --kind queue_called --queue-code R004-001
node {baseDir}/scripts/control.js inject --kind restaurant_full --restaurant-id r004
```

输出 JSON，优先复述 `summary`。
