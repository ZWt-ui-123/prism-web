// 项目工作空间 · 决策实验室 · 成果工作室 · 研究回放 · 体验空间
// 设计底线：只用已保存的真实材料与确定性规则，不调用模型、不补造数字。
import {randomUUID} from 'node:crypto';
import {error} from './core.mjs';
import {demoExploration} from './fixtures.mjs';

export const STAGES = ['定义问题', '收集材料', '研究与对照', '形成判断', '交付与跟踪'];

/**
 * 成果审核状态机的中文标签。
 * 与 STAGES（项目阶段）是两套概念：一个是项目进度，一个是成果的审核生命周期。
 */
export const STAGE_LABELS = {
  draft: '草稿',
  pending: '待审',
  approved: '已通过',
  rejected: '已驳回',
  published: '已发布',
};
export const STAGE_HINT = {
  定义问题: '先把目标、范围与不做什么写清楚。',
  收集材料: '补充材料，并确认每条材料的来源与获取时间。',
  研究与对照: '把主张放回条件，比较分歧而不是投票。',
  形成判断: '写下选择、依据、反对意见与重新评估条件。',
  交付与跟踪: '把成果交出去，并记录哪些变化需要复核。'
};

export const PROJECT_TEMPLATES = [
  {
    id: 'tech-selection', name: '技术选型包', task: '在两个以上技术方案之间做可解释的选择',
    audience: '开发者、技术负责人', artifactKind: 'memo',
    inputs: ['候选方案清单', '硬约束（合规、部署方式、成本上限）', '现有技术栈', '官方文档与社区经验'],
    steps: ['写清约束与不可妥协项', '为每个方案收集官方材料', '按维度建立对照', '记录选择与拒绝理由', '写明重新评估触发条件'],
    deliverables: ['选型决策记录', '条件对照矩阵', '待验证清单'],
    methods: ['决策实验室：硬约束先行', '证据包：每条判断可定位', '缺口清单：区分「未检索到」与「不存在」'],
    acceptance: ['每个方案都有可定位材料', '未知项保留为未知', '写明什么变化会导致换方案'],
    questions: ['这次选型的硬约束是什么？', '哪些方案已被现有材料排除？', '什么条件下应重新评估？'],
    criteria: [{name: '部署成本', unit: '元/月', direction: 'lower', kind: 'preference', weight: 3}, {name: '运维负担', direction: 'lower', kind: 'preference', weight: 3}, {name: '接口能力', direction: 'higher', kind: 'preference', weight: 4}]
  },
  {
    id: 'product-opportunity', name: '产品机会研究包', task: '判断一个机会是否值得继续投入',
    audience: '产品经理、创业者、咨询', artifactKind: 'brief',
    inputs: ['目标用户与场景', '公开讨论与访谈记录', '竞品材料', '内部已知事实'],
    steps: ['写清假设与范围', '按需求、场景、障碍、替代方式整理证据', '保留反例', '把缺口变成验证任务'],
    deliverables: ['机会研究简报', '证据缺口清单', '下一步验证任务'],
    methods: ['问题树：把大问题拆成可检索的子问题', '反例检查：主动找失败案例', '决策日志：记录当时的判断依据'],
    acceptance: ['不把定性样本当总体比例', '反例与支持证据同时存在', '每个行动对应一个未决问题'],
    questions: ['目标用户在什么场景下遇到这个问题？', '现有替代方案为什么不够用？', '有哪些反例或失败案例？'],
    criteria: [{name: '证据强度', direction: 'higher', kind: 'preference', weight: 4}, {name: '验证成本', direction: 'lower', kind: 'preference', weight: 2}]
  },
  {
    id: 'academic-reading', name: '学术阅读与课题探索包', task: '读懂一组材料并形成可解释的主题笔记',
    audience: '研究生、研究者、自学者', artifactKind: 'cards',
    inputs: ['论文或教材片段', '领域术语表', '阅读目标'],
    steps: ['建立概念与前置知识', '逐条摘录并标注条件', '记录不同研究的条件差异', '形成主题笔记'],
    deliverables: ['主题笔记', '概念卡', '未决问题'],
    methods: ['证据阅读器：引文定位到段落', '概念关系审核：候选关系需人工确认', '迁移练习：换条件重新解释'],
    acceptance: ['引文可定位', '区分原文表述与自己的解释', '不把共现当因果'],
    questions: ['这篇材料的核心主张与条件是什么？', '不同研究的差异来自条件还是结论？', '还有哪些概念没有理解？'],
    criteria: [{name: '证据一致性', direction: 'higher', kind: 'preference', weight: 4}]
  },
  {
    id: 'course-design', name: '教学设计与课程材料包', task: '把资料变成可教、可练、可检查的课程',
    audience: '教师、培训师、课程设计者', artifactKind: 'outline',
    inputs: ['学习者基础', '课时与目标', '可用材料'],
    steps: ['先做简短诊断', '按目标拆分学习任务', '为每个任务配练习与产出', '设计检查标准'],
    deliverables: ['课程大纲', '练习与参考答案', '学习证据清单'],
    methods: ['目标式学习：任务是产出而不是阅读', '错因分类：记忆失败/概念混淆/条件遗漏'],
    acceptance: ['每个任务有可检查产出', '评分规则与目标一致', '不把模型评分当能力认证'],
    questions: ['学习者课前已经会什么？', '哪些概念必须先修？', '用什么证明这次真的学会了？'],
    criteria: [{name: '目标覆盖', direction: 'higher', kind: 'preference', weight: 4}]
  },
  {
    id: 'creator-research', name: '创作者研究与内容核对包', task: '写出重要事实可定位的内容',
    audience: '创作者、编辑、内容团队', artifactKind: 'brief',
    inputs: ['选题与受众问题', '资料包', '事实清单'],
    steps: ['先建立资料包', '列出关键事实与争议点', '逐段写作并保留引用', '发布前核对数字与单位'],
    deliverables: ['长文', '事实清单', '多形式改编'],
    methods: ['成果工作室：同一证据包生成不同交付物', '引用核对：只改文风不改事实'],
    acceptance: ['重要事实可定位', '不把摘要当全文', '改编不重新编造数字'],
    questions: ['读者最需要哪三个事实？', '哪些说法目前只有单一来源？', '哪些数字存在版本差异？'],
    criteria: [{name: '事实可核对', direction: 'higher', kind: 'preference', weight: 5}]
  },
  {
    id: 'personal-decision', name: '个人复杂决策包', task: '在大额消费、职业选择等场景下写出理由',
    audience: '普通知识消费者', artifactKind: 'memo',
    inputs: ['备选方案', '预算与时间', '不可妥协项'],
    steps: ['分清硬约束与偏好', '为每个方案记录证据与假设', '做敏感性检查', '写下重新评估条件'],
    deliverables: ['决策简报', '条件清单'],
    methods: ['决策实验室：未知保持未知', '价值权衡：偏好不改变事实'],
    acceptance: ['不输出无依据的成功概率', '不替用户做不可逆决定'],
    questions: ['哪些条件是不能妥协的？', '哪个未知项最可能改变结论？'],
    criteria: [{name: '总成本', direction: 'lower', kind: 'preference', weight: 3}, {name: '可逆性', direction: 'higher', kind: 'preference', weight: 3}]
  }
];

const now = () => new Date().toISOString();
const text = (value, max) => String(value ?? '').trim().slice(0, max);
const clone = value => JSON.parse(JSON.stringify(value));

function templateOf(id) {
  return PROJECT_TEMPLATES.find(t => t.id === id) || null;
}

export class WorkspaceStore {
  constructor(db) {
    this.db = db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, payload TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_questions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, parent_id TEXT, payload TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_runs(project_id TEXT NOT NULL, exploration_id TEXT NOT NULL, question_id TEXT, added_at TEXT NOT NULL, PRIMARY KEY(project_id, exploration_id));
      CREATE TABLE IF NOT EXISTS decisions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS artifacts(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, payload TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS project_events(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL, created_at TEXT NOT NULL);
      -- 外键聚合索引：避免成果库/项目概览按 exploration_id 反查时全表扫描
      CREATE INDEX IF NOT EXISTS idx_project_runs_exploration ON project_runs(exploration_id);
      CREATE INDEX IF NOT EXISTS idx_project_questions_project ON project_questions(project_id);
      CREATE INDEX IF NOT EXISTS idx_decisions_project ON decisions(project_id);
      CREATE INDEX IF NOT EXISTS idx_artifacts_project ON artifacts(project_id);
      CREATE INDEX IF NOT EXISTS idx_project_events_project ON project_events(project_id);
    `);
  }

  event(projectId, kind, detail) {
    this.db.prepare('INSERT INTO project_events(project_id,kind,detail,created_at) VALUES(?,?,?,?)')
      .run(projectId, kind, String(detail).slice(0, 400), now());
  }

  createProject(input = {}) {
    const tpl = input.templateId ? templateOf(input.templateId) : null;
    if (input.templateId && !tpl) throw error('模板不存在', 404);
    const title = text(input.title, 80) || tpl?.name || '未命名项目';
    if (title.length < 2) throw error('项目名称至少 2 个字');
    const id = randomUUID();
    const payload = {
      id, title,
      goal: text(input.goal, 300),
      scope: text(input.scope, 300),
      stage: STAGES.includes(input.stage) ? input.stage : '定义问题',
      templateId: tpl?.id || null,
      sample: Boolean(input.sample),
      createdAt: now(), updatedAt: now()
    };
    this.db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(id, JSON.stringify(payload), payload.createdAt, payload.updatedAt);
    const seedQuestions = Array.isArray(input.questions) && input.questions.length
      ? input.questions.map(q => ({label: q, parentId: null}))
      : (tpl ? tpl.questions.map(q => ({label: q, parentId: null})) : []);
    for (const q of seedQuestions) this.addQuestion(id, q, true);
    if (tpl) {
      const criteria = tpl.criteria.map(c => ({...c, id: randomUUID(), threshold: null}));
      this.createDecision(id, {
        title: tpl.name.replace('包', '') + ' · 判断记录',
        options: [{name: '方案 A', note: '请填写实际候选方案'}, {name: '方案 B', note: ''}],
        criteria
      }, true);
    }
    this.event(id, 'create', tpl ? `从模板「${tpl.name}」创建` : '创建项目');
    return this.getProject(id);
  }

  listProjects() {
    return this.db.prepare('SELECT payload FROM projects ORDER BY updated_at DESC').all().map(row => {
      const p = JSON.parse(row.payload);
      const questions = this.db.prepare('SELECT payload FROM project_questions WHERE project_id=?').all(p.id).map(r => JSON.parse(r.payload));
      const runs = this.db.prepare('SELECT exploration_id,question_id FROM project_runs WHERE project_id=?').all(p.id);
      const decisions = this.db.prepare('SELECT id FROM decisions WHERE project_id=?').all(p.id).length;
      const artifacts = this.db.prepare('SELECT id FROM artifacts WHERE project_id=?').all(p.id).length;
      return {
        ...p,
        counts: {
          questions: questions.length,
          openQuestions: questions.filter(q => q.status !== 'answered').length,
          runs: runs.length,
          decisions, artifacts
        }
      };
    });
  }

  getProject(id) {
    const row = this.db.prepare('SELECT payload FROM projects WHERE id=?').get(id);
    if (!row) throw error('项目不存在', 404);
    const project = JSON.parse(row.payload);
    const questions = this.db.prepare('SELECT payload FROM project_questions WHERE project_id=? ORDER BY created_at ASC').all(id).map(r => JSON.parse(r.payload));
    const runs = this.db.prepare('SELECT exploration_id,question_id,added_at FROM project_runs WHERE project_id=? ORDER BY added_at ASC').all(id)
      .map(r => ({explorationId: r.exploration_id, questionId: r.question_id, addedAt: r.added_at}));
    const decisions = this.db.prepare('SELECT payload FROM decisions WHERE project_id=? ORDER BY updated_at DESC').all(id).map(r => JSON.parse(r.payload));
    const artifacts = this.db.prepare('SELECT id,payload,updated_at FROM artifacts WHERE project_id=? ORDER BY updated_at DESC').all(id)
      .map(r => { const a = JSON.parse(r.payload); return {id: a.id, kind: a.kind, title: a.title, updatedAt: r.updated_at}; });
    const activity = this.db.prepare('SELECT kind,detail,created_at FROM project_events WHERE project_id=? ORDER BY id DESC LIMIT 40').all(id)
      .map(r => ({kind: r.kind, detail: r.detail, at: r.created_at}));
    return {...project, questions, runs, decisions, artifacts, activity};
  }

  updateProject(id, patch = {}) {
    const project = this.getProject(id);
    const next = {...project};
    if (patch.title !== undefined) next.title = text(patch.title, 80) || project.title;
    if (patch.goal !== undefined) next.goal = text(patch.goal, 300);
    if (patch.scope !== undefined) next.scope = text(patch.scope, 300);
    if (patch.stage !== undefined) {
      if (!STAGES.includes(patch.stage)) throw error('阶段不合法');
      next.stage = patch.stage;
      this.event(id, 'stage', `阶段推进到「${patch.stage}」`);
    }
    next.updatedAt = now();
    const payload = {id, title: next.title, goal: next.goal, scope: next.scope, stage: next.stage, templateId: next.templateId, sample: next.sample, createdAt: next.createdAt, updatedAt: next.updatedAt};
    this.db.prepare('UPDATE projects SET payload=?, updated_at=? WHERE id=?').run(JSON.stringify(payload), next.updatedAt, id);
    return this.getProject(id);
  }

  deleteProject(id) {
    const exists = this.db.prepare('SELECT id FROM projects WHERE id=?').get(id);
    if (!exists) throw error('项目不存在', 404);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM project_questions WHERE project_id=?').run(id);
      this.db.prepare('DELETE FROM project_runs WHERE project_id=?').run(id);
      this.db.prepare('DELETE FROM decisions WHERE project_id=?').run(id);
      this.db.prepare('DELETE FROM artifacts WHERE project_id=?').run(id);
      this.db.prepare('DELETE FROM project_events WHERE project_id=?').run(id);
      this.db.prepare('DELETE FROM projects WHERE id=?').run(id);
      this.db.exec('COMMIT');
    } catch (e) { try { this.db.exec('ROLLBACK'); } catch {} throw e; }
    return {deleted: true};
  }

  addQuestion(projectId, input = {}, silent = false) {
    this.getProject(projectId);
    const label = text(input.label, 160);
    if (label.length < 2) throw error('子问题至少 2 个字');
    const parentId = input.parentId ? text(input.parentId, 80) : null;
    if (parentId) {
      const parent = this.db.prepare('SELECT project_id FROM project_questions WHERE id=?').get(parentId);
      if (!parent || parent.project_id !== projectId) throw error('父问题不属于该项目', 400);
    }
    const id = randomUUID();
    const payload = {id, parentId, label, status: 'open', note: '', createdAt: now()};
    this.db.prepare('INSERT INTO project_questions VALUES(?,?,?,?,?)').run(id, projectId, parentId, JSON.stringify(payload), payload.createdAt);
    if (!silent) this.event(projectId, 'question', `新增子问题：${label}`);
    this.touch(projectId);
    return payload;
  }

  updateQuestion(projectId, questionId, patch = {}) {
    const row = this.db.prepare('SELECT project_id,payload FROM project_questions WHERE id=?').get(questionId);
    if (!row || row.project_id !== projectId) throw error('子问题不存在', 404);
    const payload = {...JSON.parse(row.payload)};
    if (patch.label !== undefined) payload.label = text(patch.label, 160) || payload.label;
    if (patch.note !== undefined) payload.note = text(patch.note, 600);
    if (patch.status !== undefined) {
      if (!['open', 'in_progress', 'answered', 'parked'].includes(patch.status)) throw error('问题状态不合法');
      payload.status = patch.status;
      this.event(projectId, 'question', `问题状态改为 ${patch.status}：${payload.label}`);
    }
    this.db.prepare('UPDATE project_questions SET payload=? WHERE id=?').run(JSON.stringify(payload), questionId);
    this.touch(projectId);
    return payload;
  }

  deleteQuestion(projectId, questionId) {
    const row = this.db.prepare('SELECT parent_id FROM project_questions WHERE id=? AND project_id=?').get(questionId, projectId);
    if (!row) throw error('子问题不存在', 404);
    const nextParent = row.parent_id || null;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // 列与 JSON payload 必须同时更新，否则读取时仍会看到旧父级
      const children = this.db.prepare('SELECT id,payload FROM project_questions WHERE parent_id=? AND project_id=?').all(questionId, projectId);
      for (const child of children) {
        const payload = {...JSON.parse(child.payload), parentId: nextParent};
        this.db.prepare('UPDATE project_questions SET parent_id=?, payload=? WHERE id=?').run(nextParent, JSON.stringify(payload), child.id);
      }
      this.db.prepare('UPDATE project_runs SET question_id=NULL WHERE question_id=? AND project_id=?').run(questionId, projectId);
      this.db.prepare('DELETE FROM project_questions WHERE id=?').run(questionId);
      this.db.exec('COMMIT');
    } catch (e) { try { this.db.exec('ROLLBACK'); } catch {} throw e; }
    this.touch(projectId);
    return {deleted: true};
  }

  addRun(projectId, input = {}) {
    this.getProject(projectId);
    const explorationId = text(input.explorationId, 80);
    if (!explorationId) throw error('缺少研究标识');
    const questionId = input.questionId ? text(input.questionId, 80) : null;
    if (questionId) {
      const q = this.db.prepare('SELECT project_id FROM project_questions WHERE id=?').get(questionId);
      if (!q || q.project_id !== projectId) throw error('子问题不属于该项目', 400);
    }
    this.db.prepare('INSERT INTO project_runs(project_id,exploration_id,question_id,added_at) VALUES(?,?,?,?) ON CONFLICT(project_id,exploration_id) DO UPDATE SET question_id=excluded.question_id')
      .run(projectId, explorationId, questionId, now());
    this.event(projectId, 'run', `关联一次研究：${explorationId.slice(0, 8)}${questionId ? '（挂到子问题）' : ''}`);
    this.touch(projectId);
    return this.getProject(projectId);
  }

  removeRun(projectId, explorationId) {
    this.db.prepare('DELETE FROM project_runs WHERE project_id=? AND exploration_id=?').run(projectId, explorationId);
    this.touch(projectId);
    return this.getProject(projectId);
  }

  createDecision(projectId, input = {}, silent = false) {
    this.getProject(projectId);
    const title = text(input.title, 120) || '未命名判断';
    const options = (Array.isArray(input.options) ? input.options : []).slice(0, 6).map((o, i) => ({
      id: randomUUID(), name: text(o.name, 60) || `方案 ${i + 1}`, note: text(o.note, 300), scores: {}
    }));
    if (options.length < 2) throw error('至少需要两个备选方案');
    const criteria = (Array.isArray(input.criteria) ? input.criteria : []).slice(0, 8).map((c, i) => ({
      id: c.id || randomUUID(),
      name: text(c.name, 40) || `维度 ${i + 1}`,
      kind: c.kind === 'hard' ? 'hard' : 'preference',
      direction: c.direction === 'lower' ? 'lower' : 'higher',
      weight: Number.isFinite(Number(c.weight)) ? Math.max(0, Math.min(5, Number(c.weight))) : 3,
      unit: text(c.unit, 12),
      threshold: c.threshold === null || c.threshold === undefined || c.threshold === '' ? null : Number(c.threshold),
      min: c.min === null || c.min === undefined || c.min === '' ? null : Number(c.min),
      max: c.max === null || c.max === undefined || c.max === '' ? null : Number(c.max)
    }));
    if (!criteria.length) throw error('至少需要一个比较维度');
    // 兼容前端把分值直接放在 option.scores 的结构
    options.forEach((o, i) => {
      const inputOption = input.options[i] || {};
      if (inputOption.scores && typeof inputOption.scores === 'object') {
        for (const c of criteria) {
          const cell = inputOption.scores[c.id];
          if (!cell) continue;
          o.scores[c.id] = normalizeCell(cell);
        }
      }
    });
    const id = randomUUID();
    const payload = {id, projectId, title, options, criteria, createdAt: now(), updatedAt: now()};
    this.db.prepare('INSERT INTO decisions VALUES(?,?,?,?,?)').run(id, projectId, JSON.stringify(payload), payload.createdAt, payload.updatedAt);
    if (!silent) this.event(projectId, 'decision', `建立判断记录：${title}`);
    this.touch(projectId);
    return payload;
  }

  updateDecision(decisionId, patch = {}) {
    const row = this.db.prepare('SELECT project_id,payload FROM decisions WHERE id=?').get(decisionId);
    if (!row) throw error('判断记录不存在', 404);
    const payload = JSON.parse(row.payload);
    if (patch.title !== undefined) payload.title = text(patch.title, 120) || payload.title;
    if (Array.isArray(patch.options)) {
      payload.options = patch.options.slice(0, 6).map((o, i) => ({
        id: o.id || payload.options[i]?.id || randomUUID(),
        name: text(o.name, 60) || `方案 ${i + 1}`,
        note: text(o.note, 300),
        scores: Object.fromEntries(Object.entries(o.scores && typeof o.scores === 'object' ? o.scores : {}).map(([k, v]) => [k, normalizeCell(v)]))
      }));
    }
    if (Array.isArray(patch.criteria)) {
      payload.criteria = patch.criteria.slice(0, 8).map((c, i) => ({
        id: c.id || payload.criteria[i]?.id || randomUUID(),
        name: text(c.name, 40) || `维度 ${i + 1}`,
        kind: c.kind === 'hard' ? 'hard' : 'preference',
        direction: c.direction === 'lower' ? 'lower' : 'higher',
        weight: Number.isFinite(Number(c.weight)) ? Math.max(0, Math.min(5, Number(c.weight))) : 3,
        unit: text(c.unit, 12),
        threshold: c.threshold === null || c.threshold === undefined || c.threshold === '' ? null : Number(c.threshold),
        min: c.min === null || c.min === undefined || c.min === '' ? null : Number(c.min),
        max: c.max === null || c.max === undefined || c.max === '' ? null : Number(c.max)
      }));
    }
    if (patch.note !== undefined) payload.note = text(patch.note, 1200);
    if (patch.decision !== undefined) payload.decision = text(patch.decision, 600);
    payload.updatedAt = now();
    this.db.prepare('UPDATE decisions SET payload=?, updated_at=? WHERE id=?').run(JSON.stringify(payload), payload.updatedAt, decisionId);
    this.touch(row.project_id);
    return payload;
  }

  getDecision(decisionId) {
    const row = this.db.prepare('SELECT project_id,payload FROM decisions WHERE id=?').get(decisionId);
    if (!row) throw error('判断记录不存在', 404);
    return {projectId: row.project_id, ...JSON.parse(row.payload)};
  }

  deleteDecision(decisionId) {
    const row = this.db.prepare('SELECT project_id FROM decisions WHERE id=?').get(decisionId);
    if (!row) throw error('判断记录不存在', 404);
    this.db.prepare('DELETE FROM decisions WHERE id=?').run(decisionId);
    this.touch(row.project_id);
    return {deleted: true};
  }

  saveArtifact(projectId, artifact) {
    const id = artifact.id || randomUUID();
    const payload = {
      ...artifact,
      id,
      projectId,
      updatedAt: now(),
      // 审核状态默认草稿。历史成果在读取侧补默认值，不改库。
      review: artifact.review || {
        status: 'draft', version: 0, updatedAt: now(), actor: null, reason: '', history: [],
      },
      // 出处分层：规则/模型产出的内容不能被当成已核实事实
      provenance: artifact.provenance || {
        draftedBy: artifact.provenance?.draftedBy || 'rule',
        reviewedBy: null,
      },
    };
    const existing = this.db.prepare('SELECT created_at,payload FROM artifacts WHERE id=?').get(id);
    if (existing) {
      // 已审核/已发布的内容一旦正文变化，旧审核结论立即失效，必须重新送审。
      // 这是「审核的是内容版本」而不是「审核一个可变对象」的关键不变量。
      const before = JSON.parse(existing.payload);
      const contentOf = (a) => JSON.stringify([a?.title, a?.sections, a?.citations, a?.note]);
      const changed = contentOf(before) !== contentOf(payload);
      if (changed && ['approved', 'published'].includes(before.review?.status)) {
        payload.review = {
          status: 'draft',
          version: Number(before.review?.version || 0) + 1,
          updatedAt: now(), actor: null, reason: '内容变更后原审核结论失效，需重新送审',
          history: [...(before.review?.history || []), {
            from: before.review.status, to: 'draft', at: now(), actor: 'system',
            reason: '内容变更后原审核结论失效，需重新送审',
          }],
        };
        payload.provenance = {...(payload.provenance || {}), reviewedBy: null};
      }
      this.db.prepare('UPDATE artifacts SET payload=?, updated_at=? WHERE id=?').run(JSON.stringify(payload), payload.updatedAt, id);
    } else {
      payload.createdAt = payload.updatedAt;
      this.db.prepare('INSERT INTO artifacts VALUES(?,?,?,?,?)').run(id, projectId, JSON.stringify(payload), payload.createdAt, payload.updatedAt);
    }
    this.touch(projectId);
    return payload;
  }

  getArtifact(id) {
    const row = this.db.prepare('SELECT payload FROM artifacts WHERE id=?').get(id);
    if (!row) throw error('成果不存在', 404);
    const a = JSON.parse(row.payload);
    // 兼容历史成果：没有 review/provenance 时补默认值，保持读取侧一致
    if (!a.review) a.review = {status: 'draft', version: 0, updatedAt: a.updatedAt || null, actor: null, reason: '', history: []};
    if (!a.provenance) a.provenance = {draftedBy: 'rule', reviewedBy: null};
    return a;
  }

  /**
   * 审核状态流转。
   *
   * 为什么需要乐观锁：两个审核员可能同时打开同一条成果，
   * 各自点「通过」和「驳回」。没有版本校验时，后提交的会静默覆盖前者，
   * 且谁都不知道发生了覆盖——这在审核场景是不可接受的。
   *
   * 每次流转都写一条台账记录（若提供了 ledger），
   * 形成「谁在什么时候把哪条从什么状态改成什么状态」的可验证历史。
   */
  transitionArtifact(id, {to, expectedVersion, actor, reason} = {}, ledger = null) {
    const row = this.db.prepare('SELECT payload,project_id FROM artifacts WHERE id=?').get(id);
    if (!row) throw error('成果不存在', 404);
    const payload = JSON.parse(row.payload);
    const from = payload.review?.status || 'draft';
    // 公网/多人场景必须带版本。缺少版本时拒绝，而不是退化为「最后写入者获胜」。
    if (expectedVersion === undefined || expectedVersion === null || !Number.isInteger(Number(expectedVersion))) {
      throw error('缺少 expectedVersion：请刷新后携带当前审核版本再提交。', 409);
    }
    const version = Number(payload.review?.version || 0);

    // 乐观锁：调用方带了期望版本就必须匹配，防止并发覆盖
    if (expectedVersion !== undefined && expectedVersion !== null && Number(expectedVersion) !== version) {
      throw Object.assign(
        error(`这条成果已被他人更新（当前版本 ${version}，你看到的是 ${expectedVersion}）。请刷新后重试，避免覆盖他人的审核结论。`, 409),
        {version},
      );
    }

    const ALLOWED = {
      draft: ['pending'],
      pending: ['approved', 'rejected', 'draft'],
      approved: ['published', 'rejected'],
      rejected: ['draft', 'pending'],
      published: [],
    };
    const allowed = ALLOWED[from] || [];
    if (!allowed.includes(to)) {
      throw error(`不能从「${STAGE_LABELS[from] || from}」直接转到「${STAGE_LABELS[to] || to}」。允许的下一步：${allowed.map(s => STAGE_LABELS[s] || s).join('、') || '无'}。`, 400);
    }

    const next = {
      ...payload,
      review: {
        status: to,
        version: version + 1,
        updatedAt: now(),
        actor: String(actor || 'local').slice(0, 80),
        reason: reason ? String(reason).slice(0, 300) : '',
        // 保留完整流转历史，随成果一起存储，导出时可见
        history: [...(payload.review?.history || []), {
          from, to, at: now(), actor: String(actor || 'local').slice(0, 80),
          reason: reason ? String(reason).slice(0, 300) : '',
        }],
      },
      // AI 产物与人工结论在数据结构上分层：
      // generated 表示由规则/模型产出，reviewed 表示已有人明确确认
      provenance: {
        ...(payload.provenance || {}),
        draftedBy: payload.provenance?.draftedBy || 'rule',
        reviewedBy: to === 'approved' || to === 'published' ? String(actor || 'local').slice(0, 80) : (payload.provenance?.reviewedBy || null),
      },
      updatedAt: now(),
    };

    const updated = this.db.prepare('UPDATE artifacts SET payload=?, updated_at=? WHERE id=? AND payload=?')
      .run(JSON.stringify(next), next.updatedAt, id, row.payload);
    if (!updated.changes) {
      throw error('这条成果在审核期间已被修改，请刷新后重试。', 409);
    }

    // 台账留痕：失败不应阻断业务（台账是附加审计，不是主流程依赖）
    if (ledger) {
      try {
        ledger.append('artifact.review', {from, to, reason: next.review.reason, version: next.review.version}, {
          subject: id, actor: next.review.actor,
        });
      } catch { /* 台账写入失败已在其他地方告警，不阻断状态流转 */ }
    }

    this.touch(row.project_id);
    return next;
  }

  /** 列出待审成果（人审面板的数据源） */
  listPendingArtifacts(limit = 100) {
    // 在 SQL 层先按 JSON 状态过滤再 LIMIT，避免「最新 200 条都不是待审」时
    // 更早的待审成果永远看不到。
    const size = Math.min(Math.max(Number(limit) || 100, 1), 200);
    return this.db.prepare(`SELECT id,project_id,payload,updated_at FROM artifacts
      WHERE json_extract(payload,'$.review.status')='pending'
      ORDER BY updated_at DESC LIMIT ?`).all(size)
      .map(row => {
        const a = JSON.parse(row.payload);
        return {
          id: a.id, projectId: row.project_id, title: a.title, kind: a.kind,
          status: a.review?.status || 'draft',
          version: Number(a.review?.version || 0),
          reviewedBy: a.review?.actor || null,
          updatedAt: row.updated_at,
        };
      });
  }

  deleteArtifact(id) {
    const row = this.db.prepare('SELECT project_id FROM artifacts WHERE id=?').get(id);
    if (!row) throw error('成果不存在', 404);
    this.db.prepare('DELETE FROM artifacts WHERE id=?').run(id);
    this.touch(row.project_id);
    return {deleted: true};
  }

  listArtifacts() {
    return this.db.prepare('SELECT id,project_id,payload,updated_at FROM artifacts ORDER BY updated_at DESC LIMIT 100').all().map(row => {
      const a = JSON.parse(row.payload);
      const project = this.db.prepare('SELECT payload FROM projects WHERE id=?').get(row.project_id);
      return {
        id: a.id, projectId: row.project_id, kind: a.kind, title: a.title,
        projectTitle: project ? JSON.parse(project.payload).title : '（项目已删除）',
        sections: Array.isArray(a.sections) ? a.sections.length : 0,
        citations: Array.isArray(a.citations) ? a.citations.length : 0,
        updatedAt: row.updated_at
      };
    });
  }

  touch(projectId) {
    this.db.prepare('UPDATE projects SET updated_at=? WHERE id=?').run(now(), projectId);
  }
}

function normalizeCell(cell) {
  if (cell === null || cell === undefined) return {value: null, note: '', evidence: null};
  if (typeof cell === 'number') return {value: Number.isFinite(cell) ? cell : null, note: '', evidence: null};
  const value = cell.value === null || cell.value === undefined || cell.value === '' ? null : Number(cell.value);
  return {
    value: Number.isFinite(value) ? value : null,
    note: text(cell.note, 200),
    evidence: cell.evidence && typeof cell.evidence === 'object'
      ? {explorationId: text(cell.evidence.explorationId, 80), claimId: text(cell.evidence.claimId, 40), quote: text(cell.evidence.quote, 400)}
      : null
  };
}

// ── 决策评估：硬约束先行，未知保持未知，权重变化可复现 ──
export function evaluateDecision(decision) {
  const options = Array.isArray(decision.options) ? decision.options : [];
  const criteria = Array.isArray(decision.criteria) ? decision.criteria : [];
  const pref = criteria.filter(c => c.kind !== 'hard');
  const hard = criteria.filter(c => c.kind === 'hard');
  const valuesOf = (c) => options.map(o => o.scores?.[c.id]?.value).filter(v => typeof v === 'number' && Number.isFinite(v));
  const bounds = new Map(criteria.map(c => {
    const vs = valuesOf(c);
    return [c.id, {
      min: typeof c.min === 'number' ? c.min : (vs.length ? Math.min(...vs) : null),
      max: typeof c.max === 'number' ? c.max : (vs.length ? Math.max(...vs) : null)
    }];
  }));
  const normalize = (c, value) => {
    const b = bounds.get(c.id);
    if (b.min === null || b.max === null) return 1;
    if (b.max === b.min) return 1;
    return c.direction === 'lower' ? (b.max - value) / (b.max - b.min) : (value - b.min) / (b.max - b.min);
  };
  const rows = options.map(o => {
    let sum = 0, known = 0, total = 0, unknownPref = 0;
    let blocked = null;
    const cells = [];
    for (const c of criteria) {
      const cell = o.scores?.[c.id] || {};
      const value = typeof cell.value === 'number' && Number.isFinite(cell.value) ? cell.value : null;
      if (c.kind === 'hard') {
        if (value === null) {
          if (!blocked) blocked = {type: 'unknown', criterion: c.name, detail: `硬约束「${c.name}」数值未知，不能判定是否达标。`};
        } else if (typeof c.threshold === 'number') {
          const pass = c.direction === 'lower' ? value <= c.threshold : value >= c.threshold;
          if (!pass && !blocked) blocked = {type: 'failed', criterion: c.name, detail: `硬约束「${c.name}」为 ${value}${c.unit || ''}，未达到门槛 ${c.threshold}${c.unit || ''}。`};
        }
        cells.push({criterionId: c.id, value, normalized: value === null ? null : Number(normalize(c, value).toFixed(4)), contribution: null});
        continue;
      }
      total += Number(c.weight) || 0;
      if (value === null) { unknownPref++; cells.push({criterionId: c.id, value: null, normalized: null, contribution: null}); continue; }
      const n = normalize(c, value);
      const w = Number(c.weight) || 0;
      sum += n * w; known += w;
      cells.push({criterionId: c.id, value, normalized: Number(n.toFixed(4)), contribution: Number((n * w).toFixed(4))});
    }
    return {
      optionId: o.id, name: o.name,
      score: known > 0 ? Number(((sum / known) * 100).toFixed(1)) : null,
      coverage: total > 0 ? Number((known / total).toFixed(3)) : 0,
      knownWeight: Number(known.toFixed(2)), totalWeight: Number(total.toFixed(2)),
      unknownCriteria: unknownPref,
      blocked, cells
    };
  });
  const eligible = rows.filter(r => !r.blocked && r.score !== null).sort((a, b) => b.score - a.score);
  const unverified = rows.filter(r => r.blocked?.type === 'unknown');
  const excluded = rows.filter(r => r.blocked?.type === 'failed');
  const gap = eligible.length > 1 ? Number((eligible[0].score - eligible[1].score).toFixed(1)) : null;

  // 权重敏感性：逐一将某个维度权重置零/加倍，看首选是否翻转。只报告可复现的计算，不做概率推断。
  const flips = [];
  if (eligible.length > 1) {
    const baseWinner = eligible[0].optionId;
    const scoreWith = (option, tweakId, factor) => {
      let s = 0, k = 0;
      for (const c of pref) {
        const cell = option.cells.find(x => x.criterionId === c.id);
        if (!cell || cell.value === null) continue;
        const w = (Number(c.weight) || 0) * (c.id === tweakId ? factor : 1);
        s += cell.normalized * w; k += w;
      }
      return k > 0 ? (s / k) * 100 : null;
    };
    for (const c of pref) {
      for (const factor of [0, 2]) {
        const rescored = eligible.map(o => ({id: o.optionId, score: scoreWith(o, c.id, factor)}))
          .filter(x => x.score !== null).sort((a, b) => b.score - a.score);
        if (rescored.length > 1 && rescored[0].id !== baseWinner) {
          const winnerName = rows.find(o => o.optionId === rescored[0].id)?.name || '其他方案';
          flips.push({
            criterionId: c.id, criterion: c.name, factor,
            detail: `如果把「${c.name}」的权重${factor === 0 ? '降为 0' : '提高 1 倍'}，首选会变为「${winnerName}」。`
          });
          break;
        }
      }
    }
  }

  return {
    rows,
    ranking: eligible.map((r, i) => ({...r, rank: i + 1})),
    winner: eligible[0] || null,
    gap,
    unverified,
    excluded,
    flips,
    weights: pref.map(c => ({id: c.id, name: c.name, weight: Number(c.weight) || 0, direction: c.direction, unit: c.unit})),
    disclaimer: '评分只在本记录给定的条件与权重下成立。未知值不参与计算，也不按 0 处理；不同单位不直接比较。'
  };
}

// ── 项目总额：已保存研究 → 可用证据、已知与未知 ──
export function summarizeRuns(runs) {
  const claims = [], sources = [], relations = [], limitations = [];
  for (const run of runs) {
    const value = run.value;
    if (!value) continue;
    for (const s of value.sources || []) sources.push({...s, explorationId: value.id, explorationQuery: value.query});
    for (const c of value.claims || []) claims.push({...c, explorationId: value.id, explorationQuery: value.query});
    for (const r of value.relations || []) relations.push({...r, explorationId: value.id, explorationQuery: value.query});
    for (const l of value.limitations || []) limitations.push(`${value.query}：${l}`);
  }
  const conditionKnown = claims.filter(c => c.condition && !String(c.condition).startsWith('未知')).length;
  const linkedClaims = new Set(claims.map(c => c.id + '@' + c.explorationId));
  return {
    runs: runs.length,
    claims,
    sources,
    relations,
    limitations,
    conditionKnown,
    conditionUnknown: claims.length - conditionKnown,
    linksMissing: sources.filter(s => !s.url).length,
    failedBranches: runs.flatMap(r => (r.value?.retrieval?.failures || []).map(f => ({query: r.value.query, ...f}))),
    emptyRuns: runs.filter(r => !r.value || (r.value.claims || []).length === 0).length,
    linkedClaims: linkedClaims.size
  };
}

export function projectOverview(workspace, store, projectId) {
  const project = workspace.getProject(projectId);
  const runs = project.runs.map(r => ({...r, value: store.get(r.explorationId)}));
  const realRuns = runs.filter(r => r.value);
  const s = summarizeRuns(realRuns);
  const next = [];
  if (!realRuns.length) next.push({kind: 'research', text: '还没有关联任何研究。先在项目内发起一次真实检索，或关联已有研究。'});
  if (s.conditionUnknown > 0) next.push({kind: 'read', text: `${s.conditionUnknown} 条摘录的适用条件仍未知，需要读原文确认，不要直接当成普遍结论。`});
  if (s.relations.length === 0 && s.claims.length > 0) next.push({kind: 'compare', text: '尚未形成关系：把材料放进分歧对照，先看条件差异再看观点差异。'});
  if (s.linksMissing > 0) next.push({kind: 'source', text: `${s.linksMissing} 条材料没有可用原文链接，引用时需说明只能核对摘要。`});
  if (s.failedBranches.length) next.push({kind: 'retry', text: `${s.failedBranches.length} 个检索分支失败，未执行的部分已记录，不会被补齐。`});
  const unanswered = project.questions.filter(q => q.status !== 'answered');
  const orphans = unanswered.filter(q => !project.runs.some(r => r.questionId === q.id));
  if (orphans.length === 1) next.push({kind: 'question', text: `子问题「${orphans[0].label}」还没有关联研究。`});
  if (orphans.length > 1) next.push({kind: 'question', text: `${orphans.length} 个子问题还没有关联研究：${orphans.slice(0, 3).map(q => q.label).join('、')}${orphans.length > 3 ? ' 等' : ''}。`});
  if (s.claims.length > 0 && !project.decisions.length) next.push({kind: 'decision', text: '有材料但还没有判断记录：把「为什么这么选」写下来，之后才能复盘。'});
  if (!project.artifacts.length && s.claims.length > 0) next.push({kind: 'artifact', text: '把当前证据整理成一份成果，避免研究只停在阅读。'});
  if (project.stage === '定义问题' && (project.goal || project.scope)) next.push({kind: 'stage', text: '目标已经写下，可以进入「收集材料」阶段。'});
  return {
    project: {...project, runs: runs.map(r => ({explorationId: r.explorationId, questionId: r.questionId, addedAt: r.addedAt, query: r.value?.query || '（研究记录不存在）', mode: r.value?.mode || null, claimCount: r.value?.claims?.length || 0, sourceCount: r.value?.sources?.length || 0}))},
    evidence: {
      runCount: realRuns.length,
      sourceCount: s.sources.length,
      claimCount: s.claims.length,
      conditionKnown: s.conditionKnown,
      conditionUnknown: s.conditionUnknown,
      relationCount: s.relations.length,
      independentDomains: countDomains(s.sources),
      linksMissing: s.linksMissing,
      failedBranches: s.failedBranches.length
    },
    // 返回全部摘录，供决策实验室关联证据；界面自行截断展示
    known: s.claims.map(c => ({claimId: c.id, explorationId: c.explorationId, text: c.text, condition: c.condition})),
    unknown: s.claims.filter(c => !c.condition || String(c.condition).startsWith('未知')).map(c => ({claimId: c.id, explorationId: c.explorationId, text: c.text})),
    next: next.slice(0, 8),
    stageHint: STAGE_HINT[project.stage] || ''
  };
}

function countDomains(sources) {
  const set = new Set();
  for (const s of sources) {
    try { set.add(s.url ? new URL(s.url).hostname : (s.author || '未标注')); } catch { set.add(s.author || '未标注'); }
  }
  return set.size;
}

// ── 成果工作室：同一证据包 → 不同交付物，引用不丢失 ──
const ARTIFACT_KINDS = {
  brief: '研究简报',
  memo: '决策备忘录',
  outline: '汇报大纲',
  faq: '问题提纲',
  cards: '知识卡片'
};

export function artifactKinds() {
  return Object.entries(ARTIFACT_KINDS).map(([id, name]) => ({id, name}));
}

export function buildArtifact({project, runs, kind = 'brief'}) {
  if (!ARTIFACT_KINDS[kind]) throw error('成果类型不支持');
  const s = summarizeRuns(runs);
  const citations = [];
  const cite = (claim) => {
    if (!claim) return '';
    const n = citations.length + 1;
    citations.push({
      n, claimId: claim.id, explorationId: claim.explorationId, explorationQuery: claim.explorationQuery,
      text: claim.text, condition: claim.condition,
      sourceId: claim.evidence?.sourceId, quote: claim.evidence?.quote || '',
      source: (runs.find(r => r.value?.id === claim.explorationId)?.value?.sources || []).find(x => x.id === claim.evidence?.sourceId) || null
    });
    return `[${n}]`;
  };
  const bullet = (claim) => `- ${claim.text}${cite(claim)}${claim.condition && !String(claim.condition).startsWith('未知') ? `（适用条件：${claim.condition}）` : '（适用条件：材料未明确）'}`;
  const conditionLine = (claim) => claim.condition && !String(claim.condition).startsWith('未知') ? claim.condition : '材料未明确';
  const projectTitle = project.title;
  const sections = [];
  const push = (heading, lines, note) => sections.push({id: randomUUID(), heading, body: lines.join('\n'), ...(note ? {note} : {})});

  const lead = `以下内容由本项目已保存的材料按规则整理，不是模型重写，也不代表事实已核实。共 ${s.runs} 次研究、${s.sources.length} 条材料、${s.claims.length} 条摘录。`;

  if (kind === 'brief') {
    push('研究问题与范围', [
      project.goal ? `目标：${project.goal}` : '目标：尚未填写。',
      project.scope ? `范围：${project.scope}` : '范围：尚未填写。',
      ...runs.filter(r => r.value).map(r => `- 已保存研究：${r.value.query}（${r.value.claims?.length || 0} 条摘录，${r.value.sources?.length || 0} 条材料）`)
    ]);
    push('材料说明', [lead, s.sources.length ? `材料全部来自知乎公开检索摘要，不是全文；${s.linksMissing ? `${s.linksMissing} 条没有可用原文链接。` : '均带原文链接。'}` : '目前没有关联材料，本简报只是结构。']);
    push('关键发现', s.claims.length ? s.claims.slice(0, 10).map(bullet) : ['暂无可用摘录：没有材料时不生成结论。']);
    push('条件与分歧', s.relations.length
      ? s.relations.slice(0, 8).map(r => `- ${relationLabel(r.type)}：${r.reason}`)
      : ['当前没有已保存的关系记录。条件差异需要在「分歧对照」中人工确认。']);
    push('未知与缺口', [
      s.conditionUnknown ? `- ${s.conditionUnknown} 条摘录的适用条件为未知，不能当成普遍结论。` : '- 已保存摘录都抽取到条件，但仍需读原文确认。',
      s.failedBranches.length ? `- ${s.failedBranches.length} 个检索分支失败：${s.failedBranches.map(f => f.intent).join('、')}。未执行不等于没有材料。` : '- 本次记录没有失败分支。',
      ...s.limitations.slice(0, 4).map(l => `- ${l}`)
    ]);
    push('下一步', nextLines(project, s));
  } else if (kind === 'memo') {
    const decision = project.decisions?.[0] || null;
    const evaluation = decision ? evaluateDecision(decision) : null;
    push('决策问题', [project.goal ? `要决定的是：${project.goal}` : '尚未写清决策目标。', `当前阶段：${project.stage}`]);
    push('备选方案', decision ? decision.options.map(o => `- ${o.name}${o.note ? `：${o.note}` : ''}`) : ['尚未建立判断记录：可在「决策」中填写备选方案与约束。']);
    push('硬约束', decision && decision.criteria.filter(c => c.kind === 'hard').length
      ? decision.criteria.filter(c => c.kind === 'hard').map(c => `- ${c.name}：门槛 ${c.threshold ?? '未填写'}${c.unit || ''}（${c.direction === 'lower' ? '越低越好' : '越高越好'}）`)
      : ['没有记录硬约束。请先写清不可妥协项，再比较偏好。']);
    push('证据摘要', s.claims.length ? s.claims.slice(0, 8).map(bullet) : ['没有可用摘录。']);
    push('评估结果', evaluation ? [
      ...evaluation.ranking.map(r => `- 第 ${r.rank} 位：${r.name}，可比分 ${r.score}（覆盖 ${Math.round(r.coverage * 100)}% 的偏好权重）`),
      evaluation.excluded.length ? `- 硬约束未通过：${evaluation.excluded.map(e => `${e.name}（${e.blocked.detail}）`).join('；')}` : '- 没有方案因硬约束被排除。',
      evaluation.unverified.length ? `- 硬约束无法判定：${evaluation.unverified.map(e => e.name).join('、')}（数值未知）` : '- 硬约束均已有数值。',
      ...evaluation.flips.map(f => `- 翻转条件：${f.detail}`),
      `- ${evaluation.disclaimer}`
    ] : ['尚未建立判断记录。']);
    push('建议与边界', decision?.decision ? [decision.decision] : ['尚未写下结论。结论应由人填写，工具只提供可比依据。']);
    push('重新评估触发条件', [
      ...(evaluation?.flips || []).map(f => `- ${f.detail}`),
      '- 任一硬约束数值变化，或出现新的关键材料时，本备忘录需要重做。',
      '- 本备忘录不包含成功概率，也不替代专业意见。'
    ]);
  } else if (kind === 'outline') {
    push('一句话结论', [s.claims.length ? `基于 ${s.claims.length} 条摘录，可讲清 ${new Set(s.claims.map(c => c.condition)).size} 类适用条件；结论仍待原文复核。` : '当前没有材料，无法形成结论。']);
    push('开场：问题与范围', [`- 为什么研究：${project.goal || '（未填写）'}`, `- 边界：${project.scope || '（未填写）'}`]);
    push('主体一：材料怎么来', [`- ${s.runs} 次真实检索，${s.sources.length} 条材料，${s.relations.length} 条关系记录。`, '- 检索范围与失败分支要主动说明，不夸大覆盖面。']);
    push('主体二：关键发现', s.claims.slice(0, 6).map(bullet));
    push('主体三：条件与反例', s.relations.length ? s.relations.slice(0, 6).map(r => `- ${relationLabel(r.type)}：${r.reason}`) : ['- 尚未记录反例或条件差异，汇报时应明说。']);
    push('结尾：未决与行动', nextLines(project, s));
  } else if (kind === 'faq') {
    push('使用说明', ['下列问题由已保存摘录按规则生成，用于准备答疑，不是对外结论。']);
    push('问题清单', s.claims.slice(0, 10).map((c, i) => `${i + 1}. 关于「${shortOf(c.text)}」，材料怎么说？${cite(c)}\n   - 可回答依据：${c.text}\n   - 必须同时说明条件：${conditionLine(c)}`));
    push('目前答不上来的', [
      s.conditionUnknown ? `- ${s.conditionUnknown} 条摘录缺少明确条件，相关问题只能回答「材料未说明」。` : '- 摘录都带条件，但仍需核对原文。',
      ...s.failedBranches.slice(0, 3).map(f => `- 分支「${f.intent}」失败：${f.error}`)
    ]);
  } else {
    push('概念卡', uniqByConcept(s.claims).slice(0, 10).map(c => `${shortOf(c.text, 24)}\n${c.text}${cite(c)}\n适用条件：${conditionLine(c)}\n`));
    push('使用提醒', ['卡片只记录材料中的表述；记忆卡片不等于理解，仍需要能解释条件与反例。']);
  }
  return {
    kind, title: `${projectTitle} · ${ARTIFACT_KINDS[kind]}`, sections, citations,
    note: '由已保存证据按规则整理。编辑正文不会自动改变引用；导出前请核对每条引用。',
    generatedAt: now()
  };
}

function relationLabel(type) {
  return ({conditional_difference: '条件差异', compatible: '观点兼容', value_preference_difference: '价值取舍', insufficient_context: '上下文不足'})[type] || type;
}
function shortOf(text, max = 18) {
  const t = String(text || '').replace(/\s+/g, ' ');
  return t.length > max ? t.slice(0, max) + '…' : t;
}
function uniqByConcept(claims) {
  const seen = new Set();
  return claims.filter(c => {
    const key = String(c.condition || '').replace(/^(未知|材料未明确).*/, '未知');
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}
function nextLines(project, s) {
  const lines = [];
  if (!s.runs) lines.push('- 先补充一次真实检索，再谈结论。');
  const open = (project.questions || []).filter(q => q.status !== 'answered').slice(0, 3);
  for (const q of open) lines.push(`- 待解决：${q.label}`);
  if (s.conditionUnknown) lines.push(`- 核对 ${s.conditionUnknown} 条摘录的原文条件。`);
  if (!s.relations.length) lines.push('- 做一次条件对照，记录「不同在哪里」而不是「谁对」。');
  lines.push('- 把本轮判断与未决项写进决策日志，便于之后复盘。');
  return lines;
}

export function artifactMarkdown(artifact, project) {
  const lines = [
    `# ${mdSafe(artifact.title)}`,
    '',
    `项目：${mdSafe(project?.title || '（未知）')}`,
    `生成时间：${mdSafe(artifact.generatedAt || artifact.updatedAt || '')}`,
    `类型：${mdSafe(ARTIFACT_KINDS[artifact.kind] || artifact.kind)}`,
    '',
    `> ${mdSafe(artifact.note || '由已保存证据整理。')}`,
    ''
  ];
  for (const s of artifact.sections || []) {
    // 标题与正文均来自用户可编辑内容，必须转义后再拼进 Markdown
    lines.push(`## ${mdSafe(s.heading)}`, '', mdSafeBlock(s.body || ''), '');
  }
  if (artifact.citations?.length) {
    lines.push('## 引用来源', '');
    for (const c of artifact.citations) {
      // 来源标题与摘录同样来自外部内容，按 Markdown 口径转义（原仅做 HTML 转义）
      lines.push(`${c.n}. ${mdSafe(c.source?.title || '（来源记录缺失）')}`);
      lines.push(`   - 摘录：${mdSafe(String(c.quote || '').slice(0, 300))}`);
      if (c.source?.url) lines.push(`   - 原文：${c.source.url}`);
      lines.push(`   - 备注：引用只证明片段存在，不等于事实已核实。`);
    }
  }
  return lines.join('\n');
}

// 平台来源文本导出时实体化尖括号，避免在 Markdown 预览器里被当成 HTML
function safeText(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Markdown 结构转义，与 core.mjs 的 exportMarkdown 保持同一口径。
 *
 * 用户可以把项目标题写成「# 伪标题」、把小节正文写成「## 注入」，
 * 原实现只对「引用来源」做了 safeText，标题与正文直接拼进 Markdown，
 * 导出的文档结构会被用户输入破坏（伪造标题层级、插入链接或代码块）。
 * 这里把 Markdown 控制字符变成字面量，保证导出结构只由程序决定。
 */
function mdSafe(value) {
  return String(value ?? '').replace(/[&<>\\`*_\[\]#|]/g,
    ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[ch] ?? '\\' + ch));
}

/** 正文可能是多行文本：逐行转义但保留换行，避免整段被压成一行 */
function mdSafeBlock(value) {
  return String(value ?? '').split(/\r?\n/).map(mdSafe).join('\n');
}

// ── 研究回放：只根据已保存记录，不重新调用模型 ──
export function buildReplay(value) {
  if (!value) throw error('研究不存在', 404);
  const r = value.retrieval || {};
  const phases = [];
  phases.push({
    name: '明确问题', events: [
      {title: '问题与范围', detail: value.query},
      {title: '检索设置', detail: `深度 ${r.questionMode ? '问题链接模式' : (r.plan?.length ? r.plan.length + ' 个分支' : '未记录')}；排序 ${r.sort === 'votes' ? '高赞同优先' : r.sort === 'latest' ? '最新发布优先' : '综合相关度'}；外部资料 ${r.plan?.some(p => p.provider === 'global') ? '已启用' : '未启用'}。`}
    ]
  });
  phases.push({
    name: '检索材料', events: (r.plan || []).map((p, i) => {
      const failed = (r.failures || []).find(f => f.intent === p.intent);
      return {
        title: `${p.intent} · ${p.provider === 'global' ? '全网搜索' : p.provider === 'answers' ? '问题回答' : '知乎站内'}`,
        detail: failed ? `失败：${failed.error}（失败分支不会被补齐）` : `查询式：${p.query}`,
        status: failed ? 'failed' : 'ok',
        seq: i + 1
      };
    })
  });
  phases.push({
    name: '去重与整理', events: [
      {title: '原始结果', detail: `${r.rawCount ?? 0} 条非空结果`},
      {title: '去重后', detail: `${r.uniqueCount ?? 0} 条唯一材料，剔除 ${r.duplicates ?? 0} 条重复；${r.ranking || '未记录排名口径'}`},
      {title: '展示', detail: `本次展示 ${r.displayed ?? 0} 条（上限 24 条）。`}
    ]
  });
  phases.push({
    name: '摘录与关系', events: [
      {title: '主张', detail: `${value.claims?.length || 0} 条摘录；${value.analysis?.status === 'model_proposed' ? '部分来自模型候选，未人工复核' : value.analysis?.status === 'failed' ? '模型分析失败，保留规则摘录' : '全部为规则摘录，未做语义分析'}`},
      {title: '关系', detail: `${value.relations?.length || 0} 条关系记录${value.analysis?.model ? `；模型：${value.analysis.model}` : ''}`},
      {title: '概念', detail: (value.concepts || []).length ? value.concepts.join('、') : '没有概念记录'}
    ]
  });
  phases.push({
    name: '人工复核', events: [{
      title: '复核状态',
      detail: '本次记录没有保存逐步人工复核事件。界面显示「引文已核验」只表示片段存在于摘要，不代表事实正确。',
      status: 'unknown'
    }]
  });
  phases.push({
    name: '成果与行动', events: [
      {title: '局限', detail: (value.limitations || []).slice(0, 4).join('；') || '没有记录局限。'},
      {title: '可做的下一步', detail: '导出笔记、整理进知识库、进入学习空间或建立决策记录。这些动作不会被回放自动执行。'}
    ]
  });
  return {
    explorationId: value.id, query: value.query, mode: value.mode,
    recordedAt: value.createdAt,
    derivedFrom: 'stored_record',
    note: '回放根据已保存记录呈现，不重新检索、不调用模型、不产生费用。记录未保存逐事件时间戳，因此按阶段与顺序展示。',
    phases,
    totals: {
      phases: phases.length,
      events: phases.reduce((a, p) => a + p.events.length, 0),
      claims: value.claims?.length || 0,
      sources: value.sources?.length || 0,
      failures: r.failures?.length || 0
    }
  };
}

// ── 免配置体验：明确标记的自编教学材料，不写入正式项目 ──
export function experienceSample() {
  const exploration = demoExploration('rag', '企业知识助手，先做 RAG 还是微调？');
  const id = 'experience-sample';
  const project = {
    id, title: '体验：企业知识助手先做 RAG 还是微调', goal: '在没有预算和数据的情况下，判断先验证哪条路线。',
    scope: '只看公开讨论中的条件，不替代真实评测。', stage: '研究与对照', templateId: 'tech-selection',
    sample: true, createdAt: now(), updatedAt: now(),
    questions: [
      {id: 'q1', parentId: null, label: '当资料持续更新时，哪条路线更容易验证？', status: 'in_progress', note: '', createdAt: now()},
      {id: 'q2', parentId: null, label: '什么条件下应该重新评估路线？', status: 'open', note: '', createdAt: now()}
    ],
    runs: [{explorationId: id, questionId: 'q1', addedAt: now()}],
    decisions: [], artifacts: [], activity: []
  };
  const decision = {
    id: 'experience-decision', projectId: id, title: '先验证哪条路线',
    options: [
      {id: 'o1', name: '先验证检索', note: '资料每周更新', scores: {}},
      {id: 'o2', name: '先验证输出约束', note: '格式要求稳定', scores: {}}
    ],
    criteria: [
      {id: 'k1', name: '验证成本', kind: 'preference', direction: 'lower', weight: 3, unit: '人日', threshold: null, min: 0, max: 10},
      {id: 'k2', name: '对资料更新的适应性', kind: 'preference', direction: 'higher', weight: 4, unit: '分', threshold: null, min: 0, max: 5},
      {id: 'k3', name: '必须离线部署', kind: 'hard', direction: 'higher', weight: 0, unit: '', threshold: 1, min: null, max: null}
    ],
    createdAt: now(), updatedAt: now(), note: '示例分值仅用于演示计算方式，不是实测数据。'
  };
  decision.options[0].scores = {k1: {value: 3, note: '示例'}, k2: {value: 5, note: '示例'}, k3: {value: 1, note: '示例'}};
  decision.options[1].scores = {k1: {value: 6, note: '示例'}, k2: {value: 2, note: '示例'}, k3: {value: null, note: '未知'}};
  const runs = [{explorationId: id, value: exploration}];
  const artifact = buildArtifact({project, runs, kind: 'brief'});
  return {
    sample: true, kind: 'fixture',
    badge: '体验数据 · 自编教学材料',
    note: '这里的材料、分值与结论均为自编示例，用于演示产品链路，不是知乎真实检索结果，也不写入你的正式项目。',
    steps: [
      {id: 1, title: '看懂问题树', detail: '两个子问题分别指向材料与重新评估条件。'},
      {id: 2, title: '点开一条主张', detail: '每条主张都带片段定位；引用存在不等于事实正确。'},
      {id: 3, title: '切换条件再比较', detail: '同一批材料在不同条件下可以支持不同选择。'},
      {id: 4, title: '看决策如何计算', detail: '硬约束先行，未知保持未知，权重变化可复现。'},
      {id: 5, title: '生成一份成果', detail: '同一证据包生成简报，引用编号保持可追溯。'}
    ],
    project,
    exploration,
    decision,
    decisionResult: evaluateDecision(decision),
    artifact
  };
}
