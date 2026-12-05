export const date=(s:string)=>new Date(s).toLocaleDateString('zh-CN',{month:'short',day:'numeric'});
export const dateTime=(s:string)=>new Date(s).toLocaleString('zh-CN',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
export function relativeTime(s:string):string{
  const diff=Date.now()-Date.parse(s);
  if(!Number.isFinite(diff))return date(s);
  const min=Math.floor(diff/60000);
  if(min<1)return '刚刚';
  if(min<60)return `${min} 分钟前`;
  const hour=Math.floor(min/60);
  if(hour<24)return `${hour} 小时前`;
  const day=Math.floor(hour/24);
  if(day<30)return `${day} 天前`;
  return date(s);
}
export const relationNames:Record<string,string>={conditional_difference:'条件差异',compatible:'观点兼容',value_preference_difference:'价值取舍',insufficient_context:'上下文不足'};
// 导航收敛：v0.7 起一级入口 8 个。低频工具聚合进容器页（知乎能力中心 / 检索与材料）。
// 命名原则：一眼知道是干什么的，同时不流于口水；解释放在页面说明里
export const navGroups=[
  {label:'研究',items:[
    {id:'home',label:'开始'},
    {id:'projects',label:'研究项目'},
    {id:'workspace',label:'材料研读'},
    {id:'screenshot',label:'截图证据'},
    {id:'experience',label:'新手指引'}
  ]},
  {label:'检索与产出',items:[
    {id:'records',label:'检索与材料'},
    {id:'replay',label:'研究成果'},
    {id:'artifacts',label:'报告工坊'},
    {id:'learning',label:'复习自测'}
  ]},
  {label:'知乎生态',items:[
    {id:'caps',label:'知乎能力'}
  ]}
];
export const navs=navGroups.flatMap(g=>g.items);
// 旧路由别名：所有页面与测试里的 navigate('hot') 等调用自动映射到容器页
export const NAV_ALIAS:Record<string,string>={hot:'caps',ask:'caps',knowledge:'caps',mine:'caps',archive:'records',library:'records'};
export const CAPS_TABS:Record<string,string>={hot:'hot',ask:'ask',knowledge:'knowledge',mine:'mine'};
export const RECORDS_TABS:Record<string,string>={archive:'archive',library:'materials'};
export const intentLabels:Record<string,string>={comparison:'比较选型',learning:'学习理解',evaluation:'评估判断',problem_solving:'问题解决',exploration:'开放探索'};
export const disputeTypeLabels:Record<string,string>={misattribution:'归属错误',outdated:'内容过期',insufficient_context:'上下文不足',factual_error:'事实错误'};
export const changeTypeLabels:Record<string,string>={new_evidence:'新材料',duplicate_material:'重复材料',source_edit:'来源编辑',condition_change:'条件变化',user_revision:'用户修订'};
export function classNames(...args:(string|false|null|undefined)[]):string{return args.filter(Boolean).join(' ');}
export function truncate(s:string,max=80):string{return s.length>max?s.slice(0,max)+'…':s;}
