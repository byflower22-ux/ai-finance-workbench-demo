const $ = (id) => document.getElementById(id);
const rentFile = '12月物业账单（示例）.pdf';
const taxiFile = '打车电子发票（示例）.pdf';
const contractFile = '办公室租赁合同（示例）.pdf';
const batchFile = '12月费用汇总（示例）.xlsx';
const batchSheet = '付款明细';
const batchRows = [
  {row:2, location:'上海', amount:8100, companyIndex:0},
  {row:3, location:'杭州', amount:6250, companyIndex:1, missingAccount:true},
  {row:4, location:'深圳', amount:7400, companyIndex:0},
  {row:5, location:'广州', amount:5900, companyIndex:1},
  {row:6, location:'成都', amount:4750},
];
const examples = [
  ['付', '办理房租付款', '请付12月办公室租金和物业费，走行政部费用。', [rentFile, contractFile]],
  ['票', '再办一笔打车报销', '这张打车票也帮我报销一下', [taxiFile]],
  ['表', '一份材料生成多张单据', '请根据汇总表按付款公司和收款单位分别生成 12 月办公室租金付款申请。', [batchFile]],
];
const defaultFeature = 'finance-intake';
const conversationFeatures = {
  [defaultFeature]: {
    label: 'AI提单',
    skill: 'AI报销付款提单',
    subtitle: 'AI提报销付款单',
    preparationPlaceholder: [
      '例如：',
      `• 客户拜访的打车费共 ${demoExpenses.taxi} 元，请帮我报销。`,
      '• 去广州出差的往返交通费，请按附件报销。',
      '• 请付 12 月办公室租金，分摊到行政部。',
      '• 请按账单支付本月物业费，费用由行政部承担。',
      '• 请按汇总表里的付款公司和收款单位，分别生成付款申请。',
    ].join('\n'),
    purpose: '报销付款 AI提单',
    title: 'AI提单助手',
    description: '提供发票、账单或合同，再用一句话说明用途。助手会帮你生成报销或付款草稿。',
    placeholder: '描述你要办理的付款或报销，也可以继续补充材料…',
    note: '请在申请页核对金额、收款信息与材料，再确认提交。',
    shortcuts: [
      {label:'房租付款', detail:'物业账单和租赁合同', example:examples[0]},
      {label:'打车报销', detail:'电子发票和出行事由', example:examples[1]},
      {label:'一份材料生成多张单据', detail:'试用费用汇总表拆单', example:examples[2]},
    ],
    handleMessage: interpret,
    renderResult: renderIntakeResult,
    composerAction: () => button('查看我的申请', 'secondary', () => showPage('list')),
    summarize: summarizeIntakeConversation,
  },
};
const applicationStatuses = {
  draft:'草稿',
  pendingApproval:'待审批',
  inApproval:'审批中',
  pendingFinanceApproval:'待财务审批',
  pendingPayment:'待支付',
  paid:'已支付',
};
const applicationStatus = (draft) => draft.applicationStatus ?? 'draft';
const isSubmitted = (draft) => applicationStatus(draft) !== 'draft';
const money = (value) => Number.isFinite(value) ? value.toLocaleString('zh-CN', {minimumFractionDigits:2, maximumFractionDigits:2}) : '待填写';
const timers = new Set();
let generation = 0;
let state;
let conversation;
let stagedFiles = [];
let currentPage = 'chat';
let openDraftId = null;
let pendingConfirmation = null;
let draftReturnPage = 'chat';
let draftReturnScroll = 0;
const applicationFilters = {query:'', kind:'', status:'', page:1, size:10, sort:'descending'};

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function button(label, className, action) {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function addMessage(text, options = {}, target = conversation) {
  const draft = options.draftId && findDraft(options.draftId);
  target.messages.push(draft ? {...options, ...draftReply(draft, text)} : {text, ...options});
  render();
}

function draftReply(draft, text) {
  const documentNo = draft.erpNo || draft.id;
  return {text:'单据编号：' + documentNo + '。' + text, draftId:draft.id, documentNo};
}

function makeConversation(feature = defaultFeature, title = '新会话') {
  return {feature, title, messages: [], input: '', files: []};
}

function openConversation(target) {
  conversation.input = $('input').value;
  conversation.files = [...stagedFiles];
  conversation = target;
  $('input').value = target.input;
  stagedFiles = [...target.files];
  showPage('chat');
  render();
  renderAttachments();
  $('timeline').scrollTop = $('timeline').scrollHeight;
}

function resetDemo() {
  generation++;
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  const sample = makeConversation(defaultFeature, '房租付款示例');
  conversation = makeConversation();
  state = {drafts: [], conversations: [conversation, sample], nextId: 1};
  stagedFiles = [];
  currentPage = 'chat';
  openDraftId = null;
  Object.assign(applicationFilters, {query:'', kind:'', status:'', page:1, size:10, sort:'descending'});
  $('input').value = '';
  const [, , description, files] = examples[0];
  const starter = makeDraft('rent', files, 12, sample, description);
  sample.messages.push(userMessage(description, files, sample));
  sample.messages.push(draftReply(starter, '已生成付款草稿。请核对预填信息，并补齐银行账号和费用时间。'));
  const reimbursement = makeConversation(defaultFeature, '打车报销示例');
  const [, , taxiDescription, taxiFiles] = examples[1];
  const taxi = makeDraft('taxi', taxiFiles, 12, reimbursement, '客户拜访产生的市内交通费');
  Object.assign(taxi, {company:'示例科技有限公司', payee:'演示用户', bankName:'示例银行深圳分行', account:'DEMO-BX-001'});
  taxi.status = missingFields(taxi).length ? 'pending' : 'ready';
  reimbursement.messages.push(userMessage(taxiDescription, taxiFiles, reimbursement));
  reimbursement.messages.push(draftReply(taxi, '已生成打车报销草稿，发票和差旅分摊已带入。'));
  state.conversations.push(reimbursement);
  seedSubmittedApplications();
  render();
  showPage('chat');
  renderAttachments();
}

function seedSubmittedApplications() {
  const samples = [
    ['rent', '11月仓库租金付款', 'pendingApproval', 6850, null, 1],
    ['taxi', '华南客户拜访交通费报销', 'inApproval', 216, null, 2],
    ['rent', '新加坡云服务费用付款', 'pendingFinanceApproval', null, ['USD', 620], 3],
    ['taxi', '广州培训差旅报销', 'pendingPayment', 840, null, 4],
    ['rent', '海外会议场地付款', 'paid', null, ['SGD', 385], 5],
  ];
  for (const [kind, documentTitle, status, domesticAmount, foreign, daysAgo] of samples) {
    const amount = foreign ? Math.round(foreign[1] * exchangeRates[foreign[0]] * 100) / 100 : domesticAmount;
    const submittedAt = new Date();
    submittedAt.setDate(submittedAt.getDate() - daysAgo);
    submittedAt.setHours(9 + daysAgo, 15, 0, 0);
    const createdAt = new Date(submittedAt.getTime() - 3600000);
    const rent = kind === 'rent';
    const expenseDate = createdAt.toLocaleDateString('sv-SE');
    const source = makeConversation();
    const draft = makeDraft(kind, [], createdAt.getMonth() + 1, source, documentTitle);
    Object.assign(draft, {
      documentTitle, status:'ready', applicationStatus:status, amount, createdAt, submittedAt, expenseDate,
      erpNo:'DEMO-' + (rent ? 'FK-' : 'BX-') + draft.id.slice(1),
      company:financeCompanies[foreign ? 1 : 0],
      expense:rent ? (foreign ? '会务费' : '房租') : '交通',
      category:rent && foreign ? '开课成本' : draft.category,
      payee:rent ? '示例供应商' : draft.payee, account:rent ? 'DEMO-FK-001' : draft.account,
      bankName:rent ? '示例银行深圳分行' : draft.bankName,
    });
    if (foreign) Object.assign(draft, {overseas:'是', currency:foreign[0], swift:'DEMOHKHH'});
    const groups = initialExpenseGroups(draft);
    if (foreign) groups[0].allocations[0].foreignAmount = foreign[1];
    if (!rent) {
      groups[0].invoices.push({number:'DEMO-INV-' + draft.id, type:'电子普通发票', amount, tax:0, rate:'0%',
        date:expenseDate, buyer:draft.company, seller:'示例出行服务公司', verification:'模拟核验通过',
        fileName:'交通电子发票（示例）.pdf', sampleImage:true});
      draft.files.push(groups[0].invoices[0].fileName);
    }
    draft.expenseGroups = groups;
  }
}

function makeDraft(kind, files, month = 12, source = conversation, description = '') {
  const rent = kind === 'rent';
  const usingSample = files.includes(rent ? rentFile : taxiFile);
  const hasSampleContract = rent && files.includes(contractFile);
  const draft = {
    id:`D${String(state.nextId++).padStart(3, '0')}`,
    kind, month, files:[...new Set(files)], revision:1, conversation:source,
    status:'pending', company:hasSampleContract ? '示例科技有限公司' : '',
    payee:rent ? (usingSample || hasSampleContract ? '示例物业服务有限公司' : '') : '演示用户',
    account:rent ? '' : financePeople.演示用户.account, team:financePeople.演示用户.team,
    expenseDate:usingSample && !rent ? `${new Date().getFullYear()}-${String(month).padStart(2, '0')}-08` : '',
    purpose:description, amount:usingSample ? (rent ? demoRentTotal : demoExpenses.taxi) : null,
    expense:rent ? '房租及物业费' : '市内交通费',
    note:rent && usingSample ? `房租 ¥${money(demoExpenses.rent)}，物业费 ¥${money(demoExpenses.property)}` : '',
    createdAt:new Date(), applicant:'演示用户', department:'行政部', applicationType:'ordinary',
    hasInvoice:rent && !files.includes(taxiFile) ? '否' : '是', serviceFee:'否', overseas:'否',
    payeeType:rent ? '公司' : '', loanOffset:'否',
    bankName:rent ? (hasSampleContract ? '示例银行深圳分行' : '') : financePeople.演示用户.bank,
    category:rent ? '日常运营' : '差旅',
    usingSample,
  };
  state.drafts.push(draft);
  return draft;
}

function applicationType(draft) {
  return draft.applicationType ?? (['项目付款', '项目报销'].includes(draft.paymentType) ? 'project' : 'ordinary');
}

function documentProjects(value) {
  return String(value ?? '').split('、').filter((name) => Object.hasOwn(financeProjects, name));
}

function requiredApplicationFields(draft) {
  const rent = draft.kind === 'rent';
  const fields = {documentTitle:'标题', expenseDate:'费用时间', applicationType:rent ? '付款类型' : '报销类型', company:'主体公司'};
  if (rent) Object.assign(fields, {hasInvoice:'是否有发票', serviceFee:'是否付劳务费', payeeType:'收款方类型'});
  if (applicationType(draft) === 'project') fields.project = '本单关联项目';
  fields.payee = rent ? '收款单位' : '领款人';
  if (rent && draft.payeeType === '链接付款') {
    fields.paymentLink = '付款链接';
  } else if (rent) {
    fields.account = '银行账号';
    fields.bankName = '开户行';
  }
  fields.overseas = '是否海外付款';
  if (draft.overseas === '是') Object.assign(fields, {currency:'币种', swift:'SWIFT Code'});
  if (!rent) fields.loanOffset = '是否使用借款单冲抵';
  fields.purpose = '备注';
  return fields;
}

function applicationErrors(draft) {
  const values = {
    ...draft,
    applicationType:applicationType(draft),
    documentTitle:draft.documentTitle ?? title(draft),
  };
  const errors = Object.entries(requiredApplicationFields(draft)).flatMap(([name, label]) => {
    const value = values[name];
    if (String(value ?? '').trim() === '') return [{name, label, message:`请填写${label}`}];
    if (name === 'paymentLink' && !/^https?:\/\/[^\s/]+/i.test(value)) {
      return [{name, label, message:'请输入有效的付款链接'}];
    }
    return [];
  });
  return [...errors, ...loanOffsetErrors(draft), ...expenseGroupErrors({...draft, expenseGroups:draft.expenseGroups ?? initialExpenseGroups(draft)})];
}

function missingFields(draft) {
  return [...new Set(applicationErrors(draft).map(({label}) => label))];
}

function title(draft) {
  return draft.documentTitle || (draft.kind === 'rent' ? `${draft.month}月办公室房租付款` : `${draft.month}月打车报销`);
}

function summarizeIntakeConversation(item) {
  const drafts = state.drafts.filter((draft) => draft.conversation === item);
  if (!drafts.length) return item.messages.length ? '报销付款提单' : '新会话';
  const summary = drafts.slice(0, 2).map(title).join('、');
  return drafts.length > 2 ? `${summary}等${drafts.length}笔` : summary;
}

function findDraft(id) {
  return state.drafts.find((draft) => draft.id === id);
}

function tag(draft) {
  const status = applicationStatus(draft);
  return element('span', `tag ${status}`, applicationStatuses[status]);
}

function draftResultItems(draft) {
  if (draft.sourceMaterial) {
    const errors = applicationErrors(draft);
    const invalidFields = new Set(errors.map(({name}) => name));
    return {
      filled:Object.entries(requiredApplicationFields(draft)).filter(([name]) => !invalidFields.has(name)).map(([, label]) => label),
      missing:[...new Set(errors.map(({label}) => label))],
    };
  }
  return {
    filled:[draft.company, draft.payee, draft.team, draft.note].filter(Boolean),
    missing:missingFields(draft),
  };
}

function appendDraftResultCounts(card, {filled, missing}) {
  const summary = (label, items, separator) => label + ' ' + items.length + ' 项' +
    (items.length ? '：' + items.join(separator) : '');
  card.append(
    element('p', 'result-filled', summary('已填写', filled, ' · ')),
    element('p', 'result-missing', summary('还需补充', missing, '、')),
  );
}

function createResult(draft, documentNo = draft.erpNo || draft.id, grouped = false) {
  const result = element('article', `result${draft.kind === 'taxi' ? ' reimburse' : ''}${grouped ? ' batch-document' : ''}`);
  const top = element('div', 'result-top', draft.kind === 'rent' ? '付款申请' : '报销申请');
  top.append(element('span', 'result-document-no', '单据编号 ' + (draft.erpNo || documentNo)));
  const amount = Number.isFinite(draft.amount) ? `¥${money(draft.amount)}` : '金额待填写';
  const open = button(isSubmitted(draft) ? '查看详情' : '去申请', grouped ? 'secondary batch-open' : 'card-link', () => showPage('draft', draft.id));
  open.setAttribute('aria-label', `${open.textContent}：${title(draft)} ${draft.erpNo || documentNo}`);
  result.append(top);
  if (grouped) {
    const heading = element('div', 'batch-document-heading');
    heading.append(element('h3', '', title(draft)), element('strong', '', amount));
    const meta = element('div', 'batch-document-meta');
    const material = draft.sourceMaterial;
    if (material) meta.append(element('span', '', `${material.sheet} · 第 ${material.row} 行`));
    if (!isSubmitted(draft)) {
      const {filled, missing} = draftResultItems(draft);
      meta.append(element('span', '', `已填写 ${filled.length} 项`), element('span', missing.length ? 'batch-missing' : '',
        `还需补充 ${missing.length} 项${missing.length ? ` · ${missing.join('、')}` : ''}`));
    }
    const footer = element('div', 'batch-document-footer');
    footer.append(meta, open);
    result.append(heading, footer);
  } else {
    result.append(element('h3', '', title(draft)), element('p', '', `${amount} · ${draft.files.length}份材料`));
    if (!isSubmitted(draft)) appendDraftResultCounts(result, draftResultItems(draft));
    result.append(open);
  }
  return result;
}

function renderBatchResult(batch) {
  const drafts = [...new Set(batch.draftIds)].map(findDraft).filter(Boolean);
  const group = element('section', 'batch-result');
  const heading = element('header', 'batch-result-heading');
  const needsInput = drafts.filter((draft) => !isSubmitted(draft) && missingFields(draft).length).length;
  heading.append(element('h3', '', batch.fileName), element('p', '',
    `已生成 ${drafts.length} 张单据${needsInput ? ` · ${needsInput} 张需补充` : ''}`));
  group.setAttribute('aria-label', `${batch.fileName}的提单结果`);
  group.append(heading, ...drafts.map((draft) => createResult(draft, draft.id, true)));
  if (batch.issue) {
    const {row, location, draftId} = batch.issue;
    const issue = element('div', `batch-issue${draftId ? ' resolved' : ''}`);
    issue.append(element('strong', '', `第 ${row} 行 · ${location}办公室租金`));
    issue.append(element('p', '', draftId
      ? `已确认付款公司并生成单据 ${findDraft(draftId)?.erpNo || draftId}。`
      : `还需确认付款公司。可以回复「第 ${row} 行付款公司是${financeCompanies[0]}」。`));
    group.append(issue);
  }
  return group;
}

function renderIntakeResult(message) {
  if (message.intakeBatch) return renderBatchResult(message.intakeBatch);
  const edit = message.intakeEditResult;
  if (edit) {
    const card = element('article', 'result application-edit-context');
    const header = element('div', 'result-top', edit.documentType);
    header.append(element('span', 'result-document-no', '单据编号 ' + edit.documentNo));
    const lines = element('dl');
    for (const [label, value] of edit.fields) lines.append(element('dt', '', label), element('dd', '', value));
    card.append(header, element('h3', '', edit.title), lines);
    appendDraftResultCounts(card, edit.items);
    card.append(button('打开申请', 'card-link', () => showPage('draft', edit.draftId)));
    return card;
  }
  const draft = findDraft(message.draftId);
  return draft ? createResult(draft, message.documentNo) : null;
}

function startDraftEdit(draft) {
  if (isSubmitted(draft)) return;
  openConversation(draft.conversation);
  send('AI修改，单据号：' + (draft.erpNo || draft.id));
  $('input').focus();
}

// The local prototype models the result of the finance skill invoked by a message in the source conversation.
function prepareDraftEdit(documentNo, source) {
  const draft = state.drafts.find((entry) =>
    entry.conversation === source && (entry.erpNo || entry.id).toUpperCase() === documentNo.toUpperCase());
  if (!draft) return {text:'当前会话里找不到单据 ' + documentNo + '。请从「我的申请」打开对应草稿。'};
  if (isSubmitted(draft)) return {text:'申请已提交，可以打开查看详情。', draftId:draft.id};
  return {
    text:'单据编号：' + (draft.erpNo || draft.id) + '。你想修改哪项信息？请直接告诉我新内容，例如「备注改为客户拜访交通费」。',
    intakeEditResult:{
      draftId:draft.id, title:title(draft), documentNo:draft.erpNo || draft.id,
      documentType:draft.kind === 'rent' ? '付款申请' : '报销申请', items:draftResultItems(draft),
      fields:[
        ['付款公司', draft.company || '待填写'],
        ['申请人', [draft.applicant, draft.department].filter(Boolean).join(' · ')],
        ['金额', [Number.isFinite(draft.amount) ? '¥' + money(draft.amount) : '待填写', applicationForeignAmount(draft)].filter(Boolean).join(' · ')],
        ['费用时间', draft.expenseDate || '待填写'],
        ['备注', draft.purpose || '待填写'],
      ],
    },
  };
}

function createMessage(message) {
  const row = element('article', `message${message.user ? ' user' : ''}`);
  if (!message.user) {
    const icon = element('span', 'message-icon', '✦');
    icon.setAttribute('aria-label', '提单助手');
    row.append(icon);
  }
  const bubble = element('div', 'bubble');
  if (message.files?.length) {
    const files = element('div', 'message-files');
    for (const file of message.files) files.append(element('span', 'file-pill', `▤ ${file}`));
    bubble.append(files);
  }
  if (message.text) bubble.append(element('div', 'message-text', message.text));
  const result = conversationFeatures[conversation.feature].renderResult?.(message);
  if (result) bubble.append(result);
  if (message.choice && !message.choice.closed) {
    const options = element('div', 'message-options');
    for (const id of message.choice.ids) {
      const candidate = findDraft(id);
      if (candidate) {
        const choice = button(`${title(candidate)} · ${candidate.erpNo || candidate.id}`, '', () => pickTarget(message.choice, id));
        choice.disabled = Boolean(conversation.waitingForReply);
        options.append(choice);
      }
    }
    bubble.append(options);
  }
  row.append(bubble);
  return row;
}

function render() {
  const messages = $('messages');
  const timeline = $('timeline');
  const lastScroll = timeline.scrollTop;
  const closeToBottom = timeline.scrollHeight - lastScroll - timeline.clientHeight < 150;
  const hasMessages = conversation.messages.length > 0;
  renderConversationFeature();
  const feature = conversationFeatures[conversation.feature];
  const conversationTitle = feature.summarize?.(conversation) ?? conversation.title;
  const header = $('chat-heading');
  header.hidden = !hasMessages;
  $('chat-title').textContent = conversationTitle;
  $('chat-subtitle').textContent = feature.subtitle ?? feature.label;
  const preparing = isPreparingIntake();
  const slot = $(preparing ? 'preparation-slot' : 'chat-composer-slot');
  const wrap = $('composer-wrap');
  if (wrap.parentElement !== slot) slot.append(wrap);
  wrap.classList.toggle('preparation', preparing);
  $('composer-actions').hidden = preparing || !feature.composerAction;
  const attachmentSlot = $(preparing ? 'preparation-attachments-slot' : 'message-attachments-slot');
  const attachments = $('attachments');
  if (attachments.parentElement !== attachmentSlot) attachmentSlot.append(attachments);
  $('preparation-materials').hidden = !preparing;
  $('preparation-label').hidden = !preparing;
  $('attach').hidden = preparing;
  $('input').placeholder = conversation.waitingForReply ? '请等待 AI 回复…' : preparing ? feature.preparationPlaceholder : feature.placeholder;
  $('input').required = preparing;
  $('input').setAttribute('aria-label', preparing ? '业务说明' : '对话消息');
  $('send').textContent = preparing ? '发送并生成草稿' : '↑';
  $('send').setAttribute('aria-label', preparing ? '发送并生成草稿' : '发送消息');
  $('composer-note').textContent = preparing ? '请添加至少一份申请材料，并填写业务说明。' : feature.note;
  updateSendButton();
  $('welcome').hidden = hasMessages;
  messages.hidden = !hasMessages;
  messages.replaceChildren(...conversation.messages.map(createMessage));
  if (currentPage === 'chat') timeline.scrollTop = closeToBottom ? timeline.scrollHeight : lastScroll;
  $('draft-count').textContent = state.drafts.length;
  const recent = state.conversations.filter((item) => item.messages.length || item === conversation);
  $('history-caption').textContent = `最近会话 · ${recent.length}`;
  $('conversation-list').replaceChildren(...recent.map((item) => {
    const feature = conversationFeatures[item.feature];
    const heading = feature.summarize?.(item) ?? item.title;
    const row = button('', 'conversation-row', () => openConversation(item));
    row.title = heading;
    row.append(element('span', 'conversation-title', heading), element('span', 'conversation-feature', feature.subtitle ?? feature.label));
    if (item === conversation && currentPage === 'chat') row.setAttribute('aria-current', 'true');
    return row;
  }));
  if (currentPage === 'list') renderList();
}

function renderConversationFeature() {
  const view = $('chat-view');
  if (view.dataset.feature === conversation.feature) return;
  view.dataset.feature = conversation.feature;
  const feature = conversationFeatures[conversation.feature];
  const composerActions = $('composer-actions');
  const composerAction = feature.composerAction?.();
  if (composerAction) composerActions.replaceChildren(composerAction);
  else composerActions.replaceChildren();
  $('welcome-title').textContent = feature.title;
  $('welcome-description').textContent = feature.description;
  $('input').placeholder = feature.placeholder;
  $('composer-note').textContent = feature.note;
  $('welcome-examples').hidden = !feature.shortcuts?.length;
  $('conversation-shortcuts').replaceChildren(...(feature.shortcuts ?? []).map((shortcut) => {
    const action = button('', 'shortcut', () => {
    if (shortcut.example) {
      const [, , text, files] = shortcut.example;
      $('input').value = text;
      stagedFiles = [...new Set([...stagedFiles, ...files])];
      renderAttachments();
      $('input').focus();
    } else {
      $('input').value = shortcut.prompt;
      updateSendButton();
      $('input').focus();
    }
    });
    const copy = element('span', 'shortcut-copy');
    copy.append(element('strong', '', shortcut.label));
    if (shortcut.detail) copy.append(element('small', '', shortcut.detail));
    const arrow = element('span', 'shortcut-arrow', '→');
    arrow.setAttribute('aria-hidden', 'true');
    action.append(copy, arrow);
    return action;
  }));
}

function isPreparingIntake() {
  return !conversation.messages.length && Boolean(conversationFeatures[conversation.feature].preparationPlaceholder);
}

function canSend(text, files) {
  if (conversation.waitingForReply) return false;
  const hasText = Boolean(messageBody(text, conversationFeatures[conversation.feature]));
  const hasFiles = files.length > 0;
  return isPreparingIntake() ? hasText && hasFiles : hasText || hasFiles;
}

function skillPrefix(feature) {
  return feature.skill ? '【使用' + feature.skill + '技能】' : '';
}

function messageBody(text, feature) {
  const prefix = skillPrefix(feature);
  const value = text.trim();
  return prefix && value.startsWith(prefix) ? value.slice(prefix.length).trim() : value;
}

function userMessage(text, files, source = conversation) {
  const feature = conversationFeatures[source.feature];
  return {text:[skillPrefix(feature), messageBody(text, feature)].filter(Boolean).join(' '), user:true, files:[...files]};
}

function updateSendButton() {
  const waiting = Boolean(conversation.waitingForReply);
  $('input').readOnly = waiting;
  $('attach').disabled = waiting;
  $('send').disabled = !canSend($('input').value, stagedFiles);
}

function renderAttachments() {
  const panel = $('attachments');
  panel.hidden = stagedFiles.length === 0;
  panel.replaceChildren(...stagedFiles.map((name, index) => {
    const pill = element('span', 'file-pill', `▤ ${name}`);
    const remove = button('×', '', () => { stagedFiles.splice(index, 1); renderAttachments(); });
    remove.setAttribute('aria-label', `移除${name}`);
    pill.append(remove);
    return pill;
  }));
  updateSendButton();
}

function readIntention(text) {
  const month = text.match(/(?:改成|改为|是|做|申请|付款|费用月份|账期)?\s*(1[0-2]|[1-9])月/);
  const amount = text.match(/(?:金额|合计|总额)\s*(?:改成|改为|更新为)\s*([\d,.]+)\s*(万)?(?![\d,.]|\s*月)/)
    ?? text.match(/(?:改成|改为|更新为)\s*([\d,.]+)\s*(万)?\s*(?:元|块)/);
  const numericAmount = amount ? Number(amount[1].replaceAll(',', '')) * (amount[2] ? 10000 : 1) : null;
  return {
    rent: /房租|租金|物业/.test(text), taxi:/打车|车票|出租车|交通|报销/.test(text),
    stop: /先别|停止|暂停|不做了|先不做|不用了|撤回/.test(text),
    view: /查看|打开|看看.*申请/.test(text),
    update: /改成|改为|改一下|修改|纠正|补到|补给|补传|补充|加到|加上/.test(text),
    question: /[?？]|吗[。！!\s]*$|怎么|为什么|是否|需不需要|多少/.test(text),
    create: /请付|帮我|办|申请|报销一下|做一笔|生成|新建/.test(text),
    month: month ? Number(month[1]) : null,
    amount: Number.isFinite(numericAmount) && numericAmount > 0 ? numericAmount : null,
  };
}

function candidatesFor(intent, isView) {
  return state.drafts.filter((draft) => {
    if (draft.conversation !== conversation) return false;
    if (!isView && isSubmitted(draft)) return false;
    if (intent.rent !== intent.taxi) return draft.kind === (intent.rent ? 'rent' : 'taxi');
    return true;
  });
}

function pickTarget(choice, id) {
  if (choice.closed || conversation.waitingForReply) return;
  choice.closed = true;
  const draft = findDraft(id);
  if (!draft) return;
  conversation.messages.push(userMessage(`选择${title(draft)}（单据编号 ${draft.erpNo || draft.id}）`, []));
  applyToDraft(draft, choice.operation);
}

function applyToDraft(draft, operation) {
  if (operation.action === 'view') {
    addMessage(`这是${title(draft)}。`, {draftId:draft.id});
    return;
  }
  if (isSubmitted(draft)) {
    addMessage(`${title(draft)}已模拟提交，可打开申请查看结果。`, {draftId:draft.id});
    return;
  }
  if (operation.action === 'stop') {
    draft.revision++;
    draft.status = 'stopped';
    addMessage(`已暂停${title(draft)}，目前的内容保留在「我的申请」。`);
    return;
  }
  if (!operation.amount && !operation.month && !operation.fields && !operation.files.length) {
    conversation.editDraftId = draft.id;
    addMessage(`要修改${title(draft)}（单据编号 ${draft.erpNo || draft.id}）的哪项信息？可以告诉我新的金额、收款账号或备注。`);
    return;
  }
  if (operation.amount) {
    if (draft.overseas === '是') {
      addMessage('这张单的人民币金额由外币分摊换算。请打开申请，修改对应的外币金额。', {draftId:draft.id});
      return;
    }
    const groups = draft.expenseGroups ?? initialExpenseGroups(draft);
    const allocations = groups.flatMap((group) => group.allocations);
    if (allocations.length !== 1) {
      addMessage('这笔申请的总金额由费用分摊汇总。请打开申请，修改对应的分摊行。', {draftId:draft.id});
      return;
    }
    allocations[0].amount = operation.amount;
    draft.expenseGroups = groups;
    draft.amount = operation.amount;
    draft.note = '金额已由用户调整，请核对明细。';
  }
  if (operation.month) {
    draft.month = operation.month;
    if (draft.expenseDate) {
      const [year, , day] = draft.expenseDate.split('-').map(Number);
      const maxDay = new Date(year, operation.month, 0).getDate();
      draft.expenseDate = [year, String(operation.month).padStart(2, '0'), String(Math.min(day, maxDay)).padStart(2, '0')].join('-');
    }
  }
  if (operation.fields) Object.assign(draft, operation.fields);
  if (operation.files.length) {
    draft.files = [...new Set([...draft.files, ...operation.files])];
    const group = draft.expenseGroups?.[0];
    if (group) {
      for (const name of operation.files) {
        if (!group.attachments.some((file) => file.name === name) && !group.invoices.some((file) => file.fileName === name)) {
          group.attachments.push({name, type:name === contractFile ? '合同' : '其他说明材料'});
        }
      }
    }
  }
  if (draft.kind === 'rent' && operation.files.includes(contractFile)) {
    draft.company ||= '示例科技有限公司';
    draft.payee ||= '示例物业服务有限公司';
  }
  scheduleResult(draft, operation.files.length ? '已补充材料。请在申请页核对本次修改。' : '已按新信息更新申请，请核对。');
}

function waitForIntakeReply(source, delay, complete) {
  const runGeneration = generation;
  source.waitingForReply = true;
  const timer = setTimeout(() => {
    timers.delete(timer);
    if (runGeneration !== generation) return;
    source.waitingForReply = false;
    complete();
  }, delay);
  timers.add(timer);
}

function scheduleResult(draft, reply) {
  draft.status = 'processing';
  const revision = ++draft.revision;
  const source = conversation;
  waitForIntakeReply(source, draft.kind === 'rent' ? 4600 : 1700, () => {
    if (draft.revision !== revision || draft.status !== 'processing') {
      render();
      return;
    }
    draft.status = missingFields(draft).length ? 'pending' : 'ready';
    addMessage(reply, {draftId:draft.id}, source);
    if (openDraftId === draft.id) renderDraft(draft);
  });
  addMessage(`正在整理${title(draft)}（单据编号 ${draft.erpNo || draft.id}）。请等待 AI 回复。`);
}

function makeBatchDraft(item, company, source) {
  const draft = makeDraft('rent', [batchFile], 12, source, `12月${item.location}办公室租金`);
  Object.assign(draft, {
    documentTitle:`12月${item.location}办公室租金付款`,
    amount:item.amount, company, payee:`${item.location}示例物业服务有限公司`,
    account:item.missingAccount ? '' : `DEMO-RENT-${item.row}`,
    bankName:`示例银行${item.location}分行`, expense:'房租', expenseDate:`${new Date().getFullYear()}-12-05`,
    location:item.location, sourceMaterial:{fileName:batchFile, sheet:batchSheet, row:item.row},
  });
  draft.status = missingFields(draft).length ? 'pending' : 'ready';
  return draft;
}

function startBatchIntake(source) {
  if (source.messages.some((message) => message.intakeBatch?.fileName === batchFile)) {
    addMessage('这份示例汇总表已在本会话处理。可以从上方的结果卡片核对，或前往「我的申请」。');
    return;
  }
  waitForIntakeReply(source, 1700, () => {
    const timeline = $('timeline');
    const showResultStart = source === conversation && currentPage === 'chat' &&
      timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 150;
    const draftIds = batchRows.filter(({companyIndex}) => companyIndex !== undefined)
      .map((item) => makeBatchDraft(item, financeCompanies[item.companyIndex], source).id);
    const issue = {...batchRows.find(({companyIndex}) => companyIndex === undefined)};
    addMessage('', {intakeBatch:{fileName:batchFile, draftIds, issue}}, source);
    if (showResultStart) $('messages').lastElementChild.scrollIntoView({block:'start'});
  });
  addMessage('正在整理汇总表中的付款事项，请等待 AI 回复。');
}

function confirmBatchCompany(text, files) {
  if (files.length) return false;
  const match = /^第\s*(\d+)\s*行(?:的)?付款公司\s*(?:是|为|[:：])\s*(.+?)[。！!]?$/u.exec(text);
  if (!match) return false;
  const issue = conversation.messages.findLast((message) => message.intakeBatch?.issue?.row === Number(match[1]))?.intakeBatch.issue;
  if (!issue) return false;
  if (issue.draftId) {
    addMessage(`第 ${issue.row} 行已生成单据。需要修改付款公司时，请指定该单据。`);
    return true;
  }
  const company = match[2].trim();
  if (!financeCompanies.includes(company)) {
    addMessage(`请确认第 ${issue.row} 行的付款公司：${financeCompanies.join('、')}。`);
    return true;
  }
  const source = conversation;
  waitForIntakeReply(source, 700, () => {
    const draft = makeBatchDraft(issue, company, source);
    issue.draftId = draft.id;
    addMessage(`已确认第 ${issue.row} 行的付款公司并生成草稿。`, {draftId:draft.id}, source);
  });
  addMessage(`正在生成第 ${issue.row} 行的付款草稿。`);
  return true;
}

function interpret(text, files) {
  text = messageBody(text, conversationFeatures[conversation.feature]);
  const editRequest = /^AI\s*修改\s*[，,]\s*单据号\s*[：:]?\s*([a-z0-9-]+)$/i.exec(text);
  if (editRequest) {
    const {text:reply, ...result} = prepareDraftEdit(editRequest[1], conversation);
    const unresolved = conversation.messages.findLast((message) => message.choice && !message.choice.closed);
    if (unresolved) unresolved.choice.closed = true;
    conversation.editDraftId = result.intakeEditResult?.draftId;
    addMessage(reply, result);
    return;
  }
  if (confirmBatchCompany(text, files)) return;
  if (files.length === 1 && files[0] === batchFile && /分别|拆单|拆成/.test(text) && /生成|申请|请付/.test(text)) {
    delete conversation.editDraftId;
    startBatchIntake(conversation);
    return;
  }
  let intent = readIntention(text);
  const editDraft = findDraft(conversation.editDraftId);
  const isNewRequest = /另(?:外|一|起)|再(?:办|做|开|报)|新(?:建|做)|新的一笔|另一笔/.test(text) ||
    (intent.create && !intent.update && /请付|报销一下|帮我报销|帮我付款|做一笔|生成/.test(text));
  const explicitlyOther = editDraft && intent.rent !== intent.taxi && editDraft.kind !== (intent.rent ? 'rent' : 'taxi');
  const fieldEdit = /(备注|标题|付款公司|主体公司|收款账号|银行账号)\s*(?:改成|改为|更新为|[:：])\s*(.+)$/.exec(text);
  const targetText = fieldEdit ? text.slice(0, fieldEdit.index) : text.split(/改成|改为|更新为/, 1)[0];
  const documentNumbers = [...targetText.matchAll(/(?<![a-z0-9-])(?:DEMO-(?:FK|BX)-\d+|D\d+)(?![a-z0-9-])/gi)].map(([number]) => number.toUpperCase());
  const explicitDrafts = state.drafts.filter((draft) => draft.conversation === conversation &&
    (documentNumbers.length ? documentNumbers.includes(draft.id) || documentNumbers.includes(draft.erpNo) :
      targetText.includes(title(draft)) || (draft.location && targetText.includes(draft.location))));
  const hasExplicitTarget = documentNumbers.length > 0 || explicitDrafts.length > 0;
  if (isNewRequest || (explicitlyOther && !fieldEdit)) delete conversation.editDraftId;
  const selected = !hasExplicitTarget && conversation.editDraftId && !/那笔|那张|那单/.test(targetText) ? editDraft : null;
  if (intent.question) {
    if (/发票|材料|账单/.test(text)) {
      addMessage('房租付款通常先提供物业账单和租赁合同。发票是否必传，以所选业务场景的材料要求为准。当前申请仍可继续补充。');
    } else if (/含|包括|多少|金额/.test(text)) {
      const matches = hasExplicitTarget ? explicitDrafts : selected ? [selected] : candidatesFor(intent, true);
      if (matches.length === 1 && Number.isFinite(matches[0].amount)) addMessage(`${title(matches[0])}当前金额为 ¥${money(matches[0].amount)}。${matches[0].note}`);
      else addMessage('你想核对哪笔申请的金额？可以告诉我业务类型或费用月份。');
    } else addMessage('你可以继续在这里说明要办哪笔付款或报销，也可以从「我的申请」核对当前草稿。');
    return;
  }

  const unresolved = conversation.messages.findLast((message) => message.choice && !message.choice.closed)?.choice;
  if (unresolved && !files.length && !intent.create && !intent.update && !intent.stop && !intent.view &&
      explicitDrafts.length === 1 && unresolved.ids.includes(explicitDrafts[0].id)) {
    const draft = explicitDrafts[0];
    const reference = text.replace(/^(?:我说的是|我说的|我是说|就改|选)\s*/, '').replace(/[。！!\s]+$/, '');
    if ([draft.id, draft.erpNo, title(draft), draft.location, `${draft.location}那笔`].filter(Boolean).includes(reference)) {
      unresolved.closed = true;
      delete conversation.editDraftId;
      applyToDraft(draft, unresolved.operation);
      return;
    }
  }
  if (unresolved && !files.length && !intent.create && !intent.update && !intent.stop && !intent.view && intent.rent !== intent.taxi && /^(?:我说的是|我说的|我是说|就改|选)?\s*(?:房租|租金|物业费|打车|车票|交通费)[。！!\s]*$/.test(text)) {
    const matching = unresolved.ids.map(findDraft).filter((draft) => draft && draft.kind === (intent.rent ? 'rent' : 'taxi'));
    if (matching.length === 1) {
      unresolved.closed = true;
      applyToDraft(matching[0], unresolved.operation);
      return;
    }
  }

  if (intent.view || intent.stop || intent.update || (fieldEdit && (selected || hasExplicitTarget))) {
    if (unresolved) unresolved.closed = true;
    const action = intent.view ? 'view' : intent.stop ? 'stop' : 'update';
    const fieldKeys = {备注:'purpose', 标题:'documentTitle', 付款公司:'company', 主体公司:'company', 收款账号:'account', 银行账号:'account'};
    const fields = fieldEdit ? {[fieldKeys[fieldEdit[1]]]:fieldEdit[2].trim()} : null;
    const operation = {action, month:fieldEdit ? null : intent.month, amount:fieldEdit ? null : intent.amount, files, fields};
    const matches = hasExplicitTarget ? explicitDrafts : selected ? [selected] : candidatesFor(intent, action === 'view');
    if (matches.length === 1 && (hasExplicitTarget || selected || intent.rent !== intent.taxi || intent.view || !files.length)) {
      const draft = matches[0];
      if (action === 'stop' || isSubmitted(draft) || (selected !== draft && action === 'update')) delete conversation.editDraftId;
      applyToDraft(draft, operation);
    } else if (matches.length) {
      addMessage('这次操作针对哪笔申请？', {choice:{ids:matches.map((draft) => draft.id), operation, closed:false}});
    } else addMessage('暂未找到对应的申请。你可以先发材料，并说明要办理付款还是报销。');
    return;
  }

  // Keep a proposed material group in this conversation until its purpose is resolved.
  const pending = conversation.pendingIntake;
  if (!text && files.length && pending?.description && !pending.files.length) {
    intent = readIntention(pending.description);
  } else if (text && !files.length && pending?.files.length && intent.create && intent.rent !== intent.taxi) {
    files = pending.files;
  }

  if (intent.create && intent.rent !== intent.taxi) {
    if (!files.length) {
      conversation.pendingIntake = {description:text, files:[]};
      addMessage(intent.rent ? '请补充这笔付款的物业账单。' : '请补充这笔报销的发票或费用凭证。');
      return;
    }
    conversation.pendingIntake = null;
    const draft = makeDraft(intent.rent ? 'rent' : 'taxi', files, intent.month ?? 12, conversation, text || pending?.description);
    const reply = draft.usingSample ? '已生成申请草稿。请在申请页核对预填内容，并一次补齐缺项。' : '已建立申请草稿并保留材料名称。演示版请在申请页手工补充材料中的信息。';
    scheduleResult(draft, reply);
    return;
  }

  if (intent.create && /付款/.test(text) && !intent.taxi) {
    addMessage('请说明是什么付款，并添加对应账单或合同。你也可以直接体验房租付款示例。');
    return;
  }

  if (files.length) conversation.pendingIntake = {files:[...files]};
  addMessage(files.length ? '收到材料。这些文件是用于新建付款、报销，还是补充已有申请？请告诉我材料对应的业务。' : '你可以直接说要办什么，或继续说明要修改哪笔申请。');
}

function send(text, files = []) {
  if (!canSend(text, files)) return false;
  const feature = conversationFeatures[conversation.feature];
  const message = userMessage(text, files);
  if (!conversation.messages.length) {
    conversation.title = messageBody(text, feature).replace(/\s+/g, ' ').slice(0, 22) || files[0];
  }
  conversation.messages.push(message);
  showPage('chat');
  feature.handleMessage(message.text, files);
  $('timeline').scrollTop = $('timeline').scrollHeight;
  return true;
}

function showPage(page, id = null) {
  const fromDraft = currentPage === 'draft';
  if (page === 'draft' && !fromDraft) {
    draftReturnPage = currentPage;
    if (currentPage === 'chat') draftReturnScroll = $('timeline').scrollTop;
  }
  currentPage = page;
  openDraftId = page === 'draft' ? id : null;
  $('chat-view').hidden = page !== 'chat';
  $('application-view').hidden = page === 'chat';
  for (const [id, isCurrent] of [['chat-nav', page === 'chat' && conversation.feature === defaultFeature], ['list-nav', page !== 'chat']]) {
    const navItem = $(id);
    navItem.classList.toggle('active', isCurrent);
    if (isCurrent) navItem.setAttribute('aria-current', 'page');
    else navItem.removeAttribute('aria-current');
  }
  for (const item of $('conversation-list').children) item.removeAttribute('aria-current');
  const activeIndex = state.conversations.filter((item) => item.messages.length || item === conversation).indexOf(conversation);
  if (page === 'chat' && activeIndex >= 0) $('conversation-list').children[activeIndex]?.setAttribute('aria-current', 'true');
  if (page === 'list') renderList();
  if (page === 'draft' && findDraft(id)) renderDraft(findDraft(id));
  if (page === 'chat' && fromDraft && draftReturnPage === 'chat') $('timeline').scrollTop = draftReturnScroll;
}

function pageBody(heading, description, returnPage = 'chat') {
  const page = element('div', 'page-body');
  page.append(button(returnPage === 'list' ? '← 返回我的申请' : '← 返回提单对话', 'plain back-link', () => showPage(returnPage)));
  const header = element('div', 'page-title');
  header.append(element('h2', '', heading));
  page.append(header, element('p', 'page-sub', description));
  $('application-view').replaceChildren(page);
  $('application-view').scrollTop = 0;
  return page;
}

function renderList() {
  const view = $('application-view');
  const existing = view.querySelector('.applications-page');
  if (existing) {
    renderApplicationRows(existing.querySelector('.application-results'));
    return;
  }
  const page = element('div', 'page-body applications-page');
  const header = element('header', 'applications-header');
  const heading = element('h2', 'applications-title', '我的申请');
  const results = element('section', 'application-results');
  heading.id = 'applications-title';
  results.setAttribute('aria-labelledby', heading.id);
  const filters = element('form', 'application-filters');
  filters.setAttribute('aria-label', '筛选申请');
  const search = element('div', 'application-search');
  const query = element('input');
  query.type = 'search';
  query.name = 'query';
  query.value = applicationFilters.query;
  query.placeholder = '标题、申请编号、付款公司或申请人';
  query.setAttribute('aria-label', '搜索申请');
  const searchButton = element('button', 'application-search-button');
  searchButton.type = 'submit';
  searchButton.setAttribute('aria-label', '搜索');
  const searchIcon = element('span', 'application-search-icon');
  searchIcon.setAttribute('aria-hidden', 'true');
  searchButton.append(searchIcon);
  search.append(query, searchButton);
  filters.append(search,
    selectField('单据类型', 'kind', applicationFilters.kind, [['','全部类型'], ['rent','付款申请'], ['taxi','报销申请']]),
    selectField('状态', 'status', applicationFilters.status, [['','全部状态'], ...Object.entries(applicationStatuses)]));
  const compactSort = button('申请时间', 'application-sort application-sort-compact', () => toggleApplicationSort(results, compactSort));
  function applyFilters() {
    Object.assign(applicationFilters, Object.fromEntries(new FormData(filters)), {page:1});
    renderApplicationRows(results);
  }
  filters.append(button('重置', 'plain application-clear', () => {
    for (const control of filters.querySelectorAll('input, select')) control.value = '';
    applyFilters();
    query.focus();
  }));
  filters.addEventListener('submit', (event) => {
    event.preventDefault();
    applyFilters();
  });
  query.addEventListener('input', () => {
    if (!query.value && applicationFilters.query) applyFilters();
  });
  for (const control of filters.querySelectorAll('select')) {
    control.addEventListener('change', applyFilters);
  }
  header.append(heading, compactSort);
  page.append(header, filters, results);
  view.replaceChildren(page);
  view.scrollTop = 0;
  renderApplicationRows(results);
}

function updateApplicationSort(control) {
  const direction = applicationFilters.sort;
  const arrows = element('span', 'application-sort-arrows');
  arrows.setAttribute('aria-hidden', 'true');
  control.replaceChildren('申请时间', arrows);
  control.dataset.direction = direction;
  control.setAttribute('aria-label', '申请时间，当前' + (direction === 'descending' ? '从新到旧' : '从旧到新') + '，点击切换');
}

function toggleApplicationSort(results, control) {
  const compact = control.classList.contains('application-sort-compact');
  applicationFilters.sort = applicationFilters.sort === 'descending' ? 'ascending' : 'descending';
  applicationFilters.page = 1;
  renderApplicationRows(results);
  if (!compact) results.querySelector('.application-sort').focus();
}

function applicationForeignAmount(draft) {
  if (draft.overseas !== '是' || !draft.currency) return '';
  const groups = draft.expenseGroups ?? initialExpenseGroups(draft);
  const total = totalExpenseAmounts(groups.flatMap((group) => group.allocations.map((row) => row.foreignAmount)));
  return total === null ? '' : draft.currency + ' ' + money(total);
}

function renderApplicationRows(results) {
  const filter = applicationFilters;
  const query = filter.query.trim().toLowerCase();
  const matches = [...state.drafts].reverse().filter((draft) =>
    (!filter.kind || draft.kind === filter.kind) &&
    (!filter.status || applicationStatus(draft) === filter.status) &&
    [draft.id, draft.erpNo, title(draft), draft.company, draft.applicant, draft.department].some((value) => (value ?? '').toLowerCase().includes(query)))
    .sort((a, b) => ((a.submittedAt ?? a.createdAt) - (b.submittedAt ?? b.createdAt)) *
      (filter.sort === 'ascending' ? 1 : -1));
  const pages = Math.max(1, Math.ceil(matches.length / filter.size));
  filter.page = Math.min(filter.page, pages);
  const rows = matches.slice((filter.page - 1) * filter.size, filter.page * filter.size).map((draft) => {
    const open = () => showPage('draft', draft.id);
    const type = draft.kind === 'rent' ? '付款申请' : '报销申请';
    const timestamp = draft.submittedAt ?? draft.createdAt;
    const date = timestamp?.toLocaleDateString('sv-SE') ?? '—';
    const clock = timestamp?.toLocaleTimeString('zh-CN', {hour:'2-digit', minute:'2-digit'}) ?? '';
    const foreign = applicationForeignAmount(draft);
    const name = element('div', 'application-list-name');
    const metadata = element('div', 'application-list-meta');
    metadata.append(element('span', 'application-list-id', draft.erpNo || draft.id),
      element('span', 'application-list-compact-type', type),
      element('span', 'application-list-compact-company', draft.company || ''),
      element('span', 'application-list-compact-person', [draft.applicant, draft.department].filter(Boolean).join(' · ')),
      element('span', 'application-list-compact-date', [date, clock].filter(Boolean).join(' ')));
    name.append(button(title(draft), 'application-list-title', open), metadata);
    const status = tag(draft);
    const amount = Number.isFinite(draft.amount) ? '¥' + money(draft.amount) : '待填写';
    const action = isSubmitted(draft) ? '查看详情' : draft.status === 'processing' ? '查看进度' : '编辑草稿';
    const actionClass = isSubmitted(draft) || draft.status === 'processing' ? 'application-list-action' : 'application-list-action edit';
    const actionButton = button(action, actionClass, open);
    const actions = element('div', 'application-list-actions');
    actions.append(actionButton);
    if (!isSubmitted(draft)) {
      const edit = button('AI修改', 'application-list-action ai-edit', () => startDraftEdit(draft));
      if (draft.conversation.waitingForReply) {
        edit.disabled = true;
        edit.title = '请等待原会话的 AI 回复';
      }
      actions.append(edit);
    }
    const amountCell = element('div', 'application-list-amounts');
    amountCell.append(element('span', Number.isFinite(draft.amount) ? 'application-list-amount' : 'application-list-amount pending', amount));
    if (foreign) amountCell.append(element('span', 'application-list-compact-foreign', foreign));
    const timeCell = element('div', 'application-list-time');
    timeCell.append(element('span', '', date), element('small', '', clock));
    return [
      name, element('span', 'application-list-type', type), draft.company || '—', draft.applicant || '—', draft.department || '—',
      amountCell, element('span', 'application-list-foreign', foreign || '—'), status, timeCell, actions,
    ];
  });
  const foot = element('div', 'application-pagination');
  const pageSize = selectField('每页条数', 'pageSize', String(filter.size), [['10','10 条/页'], ['20','20 条/页'], ['50','50 条/页']]);
  pageSize.querySelector('select').addEventListener('change', (event) => {
    filter.size = Number(event.target.value);
    filter.page = 1;
    renderApplicationRows(results);
  });
  const prev = button('上一页', 'secondary', () => { filter.page--; renderApplicationRows(results); });
  const next = button('下一页', 'secondary', () => { filter.page++; renderApplicationRows(results); });
  prev.disabled = filter.page === 1;
  next.disabled = filter.page === pages;
  const count = element('span', 'pagination-count', `共 ${matches.length} 条`);
  count.setAttribute('aria-live', 'polite');
  const pager = element('div', 'application-pager');
  pager.append(prev, element('span', 'application-page-number', `${filter.page} / ${pages}`), next);
  foot.append(count, pageSize, pager);
  const table = applicationTable(['申请', '单据类型', '付款公司', '申请人', '申请部门', '金额（人民币）', '金额（外币）', '状态', '申请时间', '操作'], rows);
  table.classList.add('application-list-table');
  const timeHeader = table.querySelector('th:nth-child(9)');
  const sort = button('申请时间', 'application-sort', () => toggleApplicationSort(results, sort));
  timeHeader.setAttribute('aria-sort', filter.sort);
  timeHeader.replaceChildren(sort);
  updateApplicationSort(sort);
  updateApplicationSort(results.parentElement.querySelector('.application-sort-compact'));
  if (!rows.length) {
    const empty = table.querySelector('.application-empty');
    empty.replaceChildren(element('strong', '', '没有符合条件的申请'),
      element('p', '', filter.query || filter.kind || filter.status ? '可以重置筛选或试试其他关键词。' : '生成申请草稿后会在这里显示。'));
  }
  results.replaceChildren(table, foot);
}

function applicationTable(columns, rows, emptyText = '暂无记录') {
  const wrap = element('div', 'application-table-wrap');
  const table = element('table', 'application-table');
  const header = element('tr');
  for (const name of columns) {
    const cell = element('th', '', name);
    cell.scope = 'col';
    header.append(cell);
  }
  table.createTHead().append(header);
  const body = table.createTBody();
  for (const row of rows) {
    const tr = element('tr');
    for (const value of row) {
      const cell = element('td');
      cell.append(value ?? '—');
      tr.append(cell);
    }
    body.append(tr);
  }
  if (!rows.length) {
    const cell = body.insertRow().insertCell();
    cell.colSpan = columns.length;
    cell.className = 'application-empty';
    cell.textContent = emptyText;
  }
  wrap.append(table);
  return wrap;
}

function selectField(labelText, name, value, options) {
  const label = element('label', '', labelText);
  const select = element('select');
  select.name = name;
  for (const entry of options) {
    const [key, text] = Array.isArray(entry) ? entry : [entry, entry];
    const option = element('option', '', text);
    option.value = key;
    select.append(option);
  }
  select.value = value;
  label.append(select);
  return label;
}

function field(labelText, name, value, type = 'text', wide = false) {
  const label = element('label', wide ? 'wide' : '', labelText);
  const input = element('input');
  input.type = type;
  input.name = name;
  input.value = value ?? '';
  if (type === 'number') input.step = '0.01';
  label.append(input);
  return label;
}

function yesNoField(labelText, name, value, locked = false, choices = ['否', '是']) {
  const group = element('fieldset', 'yes-no-field');
  group.disabled = locked;
  const options = element('div', 'yes-no-options');
  for (const option of choices) {
    const label = element('label', 'yes-no-option');
    const input = element('input');
    input.type = 'radio';
    input.name = name;
    input.value = option;
    input.checked = option === value;
    label.append(input, element('span', '', option));
    options.append(label);
  }
  group.append(element('legend', '', labelText), options);
  return group;
}

function formSection(name, ...content) {
  const section = element('section', 'application-subsection');
  section.append(element('h4', '', name), ...content);
  return section;
}

function applicationCard(number, title, ...content) {
  const card = element('section', 'application-card');
  const header = element('div', 'application-card-header');
  const step = element('span', 'application-step', String(number));
  step.setAttribute('aria-hidden', 'true');
  header.append(step, element('h3', '', title));
  const body = element('div', 'application-card-body');
  body.append(...content);
  card.append(header, body);
  return card;
}

function fieldGroup(...fields) {
  const group = element('div', 'fields');
  group.append(...fields);
  return group;
}

function expensePanels(entries, groupId) {
  const block = element('div', 'expense-panels');
  const tabs = element('div', 'expense-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', '费用类型明细');
  const controls = entries.map(([label, panel], index) => {
    panel.classList.add('expense-panel');
    panel.id = `expense-panel-${groupId}-${index}`;
    const tab = button(label, 'expense-tab', () => select(index));
    tab.setAttribute('aria-controls', panel.id);
    return tab;
  });
  function select(index) {
    controls.forEach((control, position) => {
      control.setAttribute('aria-pressed', String(position === index));
      entries[position][1].hidden = position !== index;
    });
  }
  tabs.append(...controls);
  block.append(tabs, ...entries.map(([, panel]) => panel));
  select(0);
  return block;
}

function buildApplicationSections(draft, editable) {
  const rent = draft.kind === 'rent';
  const value = (label, name, type = 'text', wide = false) => field(label, name, draft[name], type, wide);
  const choice = (label, name, options) => selectField(label, name, draft[name] ?? '', options);
  const yesNo = (label, name, locked) => yesNoField(label, name, draft[name], locked);
  const when = (control, name, expected) => {
    control.dataset.showWhen = name;
    control.dataset.showValue = expected;
    return control;
  };
  const applicant = value('申请人', 'applicant');
  const department = value('申请部门', 'department');
  for (const control of [applicant, department]) control.querySelector('input').readOnly = true;
  const identity = fieldGroup(applicant, department);
  identity.classList.add('application-identity');
  const basic = fieldGroup(field('标题', 'documentTitle', title(draft)),
    value('费用时间', 'expenseDate', 'date'),
    selectField(rent ? '付款类型' : '报销类型', 'applicationType', applicationType(draft),
      [['ordinary', rent ? '付款' : '报销'], ['project', rent ? '项目付款' : '项目报销']]),
    choice('主体公司', 'company', [['','请选择主体公司'], ...new Set([...financeCompanies, ...(draft.company ? [draft.company] : [])])]),
    yesNo('是否有发票', 'hasInvoice', !rent));
  if (rent) basic.append(yesNo('是否付劳务费', 'serviceFee'));
  const project = when(value('本单关联项目', 'project', 'text', true), 'applicationType', 'project');
  const projectInput = project.querySelector('input');
  projectInput.readOnly = true;
  projectInput.placeholder = '请选择项目';
  if (editable) {
    const picker = button('选择项目', 'secondary', () => {
      const locked = [...project.closest('form').querySelectorAll('[data-expense-field=allocationProject]')].map((input) => input.value).filter(Boolean);
      openApplicationPicker('选择本单关联项目', ['项目名称', '项目编号'],
        Object.entries(financeProjects).map(([name, record]) => [name, name, record.code]), documentProjects(projectInput.value), (names) => {
          projectInput.value = [...new Set([...names, ...locked])].join('、');
          projectInput.dispatchEvent(new Event('input', {bubbles:true}));
        }, true);
    });
    const inline = element('span', 'application-inline-picker');
    inline.append(projectInput, picker);
    project.append(inline);
  }
  basic.append(project);

  const recipient = fieldGroup();
  const bank = value(rent ? '开户行' : '领款人开户行', 'bankName');
  const account = value(rent ? '银行账号' : '领款人银行卡账号', 'account');
  const bankInput = bank.querySelector('input');
  const accountInput = account.querySelector('input');
  const loans = rent ? null : when(loanOffsetFields(draft, editable), 'loanOffset', '是');
  if (rent) recipient.append(yesNoField('收款方类型', 'payeeType', draft.payeeType, false, ['链接付款', '公司', '个人']),
    when(value('付款链接', 'paymentLink', 'url'), 'payeeType', '链接付款'));
  const payee = rent ? value('收款单位', 'payee') : choice('领款人', 'payee', [['','请选择领款人'], ...Object.keys(financePeople)]);
  if (!rent) {
    bankInput.readOnly = accountInput.readOnly = true;
    payee.querySelector('select').addEventListener('input', (event) => {
      const person = financePeople[event.target.value];
      bankInput.value = person?.bank ?? '';
      accountInput.value = person?.account ?? '';
      loans.updateRecipient(event.target.value);
    });
  }
  recipient.append(payee, bank, account,
    yesNo('是否海外付款', 'overseas'),
    when(choice('币种', 'currency', [['','请选择'], 'JPY', 'SGD', 'MYR', 'VND', 'IDR', 'CNY', 'HKD', 'USD']), 'overseas', '是'),
    when(value('SWIFT Code', 'swift'), 'overseas', '是'));
  if (rent) {
    for (const name of ['bankName', 'account']) {
      const control = recipient.querySelector(`[name=${name}]`).closest('label');
      when(control, 'payeeType', '链接付款');
      control.dataset.showUnless = 'true';
    }
    const bankList = element('datalist');
    bankList.id = 'finance-domestic-banks';
    for (const name of financeBanks) bankList.append(new Option(name));
    bank.append(bankList);
  }

  const sections = [identity, formSection(rent ? '付款信息' : '报销信息', basic), formSection(rent ? '收款信息' : '领款信息', recipient)];
  if (loans) sections.push(formSection('借款单冲抵', fieldGroup(yesNo('是否使用借款单冲抵', 'loanOffset')), loans));
  const remark = element('label', 'wide', '备注');
  const notes = element('textarea');
  notes.name = 'purpose';
  notes.rows = 3;
  notes.value = draft.purpose ?? '';
  notes.placeholder = '请填写费用用途、业务背景或特殊事项';
  remark.append(notes);
  sections.push(formSection('补充说明', fieldGroup(remark)));

  return applicationCard(1, '申请基础信息', ...sections);
}

function updateApplicationFields(form) {
  for (const group of form.querySelectorAll('[data-show-when]')) {
    const matches = form.elements[group.dataset.showWhen]?.value === group.dataset.showValue;
    group.hidden = group.dataset.showUnless ? matches : !matches;
  }
  const bank = form.elements.bankName;
  if (bank && form.elements.payeeType) {
    if (form.elements.overseas.value === '是') bank.removeAttribute('list');
    else bank.setAttribute('list', 'finance-domestic-banks');
  }
}

function applicationFormValues(form) {
  const values = Object.fromEntries([...new FormData(form)].filter(([name]) => !/^(expense-|loan-)/.test(name))
    .map(([name, value]) => [name, String(value).trim()]));
  values.loanOffsets = values.loanOffset === '是' ? readLoanOffsets(form) : [];
  return values;
}

function markApplicationErrors(form, errors, focusFirst = false) {
  for (const hint of form.querySelectorAll('.application-field-error')) hint.remove();
  for (const control of form.querySelectorAll('[aria-invalid=true]')) {
    control.removeAttribute('aria-invalid');
    control.removeAttribute('aria-describedby');
  }
  for (const {name, message} of errors) {
    const control = form.querySelector(`[name="${name}"]`);
    if (!control) continue;
    const container = control.closest('fieldset, label, td, .loan-offset-details, .expense-panel-actions, .application-card-header');
    const hint = element('span', 'application-field-error', message);
    hint.id = `application-error-${name}`;
    container.append(hint);
    for (const input of container.querySelectorAll(`[name="${name}"]`)) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', hint.id);
    }
  }
  if (!focusFirst) return;
  const first = form.querySelector('[aria-invalid=true]');
  if (!first) return;
  const group = first.closest('details');
  if (group) group.open = true;
  const panel = first.closest('.expense-panel');
  if (panel?.hidden) form.querySelector(`[aria-controls="${panel.id}"]`)?.click();
  first.focus({preventScroll:true});
  first.scrollIntoView({block:'center', inline:'nearest'});
}

function saveFields(draft, form) {
  const values = applicationFormValues(form);
  const expenseGroups = readExpenseGroups(form);
  const amount = totalExpenseAmounts(expenseGroups.flatMap((group) => group.allocations.map((row) => row.amount)));
  if (amount !== draft.amount) draft.note = '金额已在申请页修改，请核对明细。';
  const files = [...new Set(expenseGroups.flatMap((group) => [...group.attachments.map((file) => file.name),
    ...group.invoices.map((invoice) => invoice.fileName).filter(Boolean)]))];
  if (values.documentTitle === title(draft) && !draft.documentTitle) delete values.documentTitle;
  if (values.expenseDate) draft.month = Number(values.expenseDate.slice(5, 7));
  Object.assign(draft, values, {amount, expenseGroups, files, revision:draft.revision + 1});
  draft.status = missingFields(draft).length ? 'pending' : 'ready';
  render();
  return '';
}

function renderDraft(draft) {
  if (isSubmitted(draft) && draftReturnPage === 'list') {
    renderSubmittedApplication(draft);
    return;
  }
  const rent = draft.kind === 'rent';
  const documentType = `${rent ? '付款' : '报销'}申请`;
  const page = pageBody(title(draft), `${documentType} · ${draft.erpNo || draft.id}`, draftReturnPage);
  page.classList.add('application-detail-page');
  const heading = element('header', 'application-heading');
  const headingBody = element('div', 'application-heading-body');
  const metadata = page.querySelector('.page-sub');
  metadata.append(tag(draft));
  headingBody.append(metadata, page.querySelector('.page-title'));
  const amount = element('div', 'application-heading-amount');
  const amountValue = element('strong', '', Number.isFinite(draft.amount) ? `¥${money(draft.amount)}` : '—');
  amount.append(element('span', '', '申请金额（人民币）'), amountValue);
  heading.append(headingBody, amount);
  page.append(heading);
  const form = element('form', 'form-detail');
  const toolbar = element('div', 'application-toolbar');
  const actions = element('div', 'form-actions');
  const saveStatus = element('p', 'form-status');
  saveStatus.setAttribute('role', 'status');
  toolbar.append(actions);
  headingBody.append(toolbar);
  form.append(saveStatus);
  const isEditing = !isSubmitted(draft) && draft.status !== 'processing';
  const expenses = expenseDetailsCard(draft, isEditing);
  form.append(buildApplicationSections(draft, isEditing), expenses.card);
  updateApplicationFields(form);
  form.addEventListener('change', expenses.refresh);
  if (isEditing) {
    let submittedForValidation = false;
    const validate = (focusFirst = false) => {
      const errors = applicationErrors({...draft, ...applicationFormValues(form), expenseGroups:readExpenseGroups(form)});
      markApplicationErrors(form, errors, focusFirst);
      return errors.length === 0;
    };
    form.addEventListener('input', () => { expenses.refresh(); if (submittedForValidation) validate(); });
    actions.append(button('提交申请', 'primary', () => {
      submittedForValidation = true;
      saveStatus.textContent = '';
      if (!validate(true)) return;
      const issue = saveFields(draft, form);
      if (issue || draft.status !== 'ready') {
        saveStatus.textContent = issue;
        return;
      }
      pendingConfirmation = {id:draft.id, revision:draft.revision};
      $('confirm-details').replaceChildren(
        element('strong', '', title(draft)), element('p', '', `${draft.company} → ${draft.payee}`),
        element('p', '', draft.payeeType === '链接付款' ? `付款链接：${draft.paymentLink}` : `账户：${draft.account}`), element('p', '', `申请金额 ¥${money(draft.amount)} · ${draft.files.length}份材料`),
      );
      if (draft.expenseDate) $('confirm-details').append(element('p', '', `费用时间：${draft.expenseDate}`));
      $('confirm-modal').returnValue = '';
      $('confirm-modal').showModal();
    }));
    actions.append(button('保存草稿', 'secondary', () => {
      const issue = saveFields(draft, form);
      if (!issue) renderDraft(draft);
      $('application-view').querySelector('[role=status]').textContent = issue || '已保存草稿。';
    }));
    actions.append(button('取消', 'secondary', () => showPage(draftReturnPage)));
  } else {
    toolbar.hidden = true;
    for (const input of form.querySelectorAll('input')) {
      if (input.type === 'radio') input.disabled = true;
      else input.readOnly = true;
    }
    for (const select of form.querySelectorAll('select')) select.disabled = true;
    for (const textarea of form.querySelectorAll('textarea')) textarea.readOnly = true;
    if (draft.status === 'processing') saveStatus.textContent = '正在整理，完成后即可核对。';
  }
  form.addEventListener('submit', (event) => event.preventDefault());
  page.append(form);
  expenses.refresh();
}

$('confirm-modal').addEventListener('close', () => {
  const target = pendingConfirmation;
  pendingConfirmation = null;
  if ($('confirm-modal').returnValue !== 'submit' || !target) return;
  const draft = findDraft(target.id);
  if (!draft || isSubmitted(draft) || draft.status !== 'ready' || draft.revision !== target.revision) return;
  draft.erpNo = `DEMO-${draft.kind === 'rent' ? 'FK' : 'BX'}-${draft.id.slice(1)}`;
  draft.applicationStatus = 'pendingApproval';
  draft.submittedAt = new Date();
  draft.revision++;
  addMessage(`${title(draft)}已模拟提交。`, {draftId:draft.id}, draft.conversation);
  renderDraft(draft);
});

$('chat-nav').addEventListener('click', () => {
  let target = state.conversations.find((item) => item.feature === defaultFeature && item.messages.length === 0);
  if (!target) {
    target = makeConversation(defaultFeature);
    state.conversations.unshift(target);
  }
  openConversation(target);
});
$('list-nav').addEventListener('click', () => showPage('list'));
$('new-conversation').addEventListener('click', () => {
  const modal = $('conversation-modal');
  $('conversation-options').replaceChildren(...Object.entries(conversationFeatures).map(([id, feature]) => {
    const option = button('', 'secondary conversation-option', () => {
      const fresh = makeConversation(id);
      state.conversations.unshift(fresh);
      modal.close();
      openConversation(fresh);
      $('input').focus();
    });
    option.append(element('strong', '', feature.purpose ?? feature.label), element('span', '', feature.description));
    return option;
  }));
  modal.showModal();
});
$('collapse-sidebar').addEventListener('click', () => toggleSidebar(true));
$('expand-sidebar').addEventListener('click', () => toggleSidebar(false));

function toggleSidebar(collapsed) {
  $('sidebar').hidden = collapsed;
  $('shell').classList.toggle('sidebar-collapsed', collapsed);
  $('expand-sidebar').hidden = !collapsed;
  $('collapse-sidebar').setAttribute('aria-expanded', String(!collapsed));
  $(collapsed ? 'expand-sidebar' : 'collapse-sidebar').focus();
}

$('reset').addEventListener('click', resetDemo);
$('attach').addEventListener('click', () => $('files').click());
const materialDrop = $('prepare-attach');
materialDrop.addEventListener('click', () => $('files').click());
materialDrop.addEventListener('dragover', (event) => {
  if (!event.dataTransfer.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
  materialDrop.classList.add('dragging');
});
materialDrop.addEventListener('dragleave', (event) => {
  if (!materialDrop.contains(event.relatedTarget)) materialDrop.classList.remove('dragging');
});
materialDrop.addEventListener('drop', (event) => {
  event.preventDefault();
  materialDrop.classList.remove('dragging');
  stageMaterials(event.dataTransfer.files);
});
$('files').addEventListener('change', () => {
  stageMaterials($('files').files);
  $('files').value = '';
});
function stageMaterials(files) {
  const supported = [...files].filter((file) => file.type.startsWith('image/') ||
    /\.(pdf|xlsx?|png|jpe?g|webp|gif|heic|heif|bmp|tiff?|svg|avif)$/i.test(file.name));
  stagedFiles = [...new Set([...stagedFiles, ...supported.map((file) => file.name)])];
  const feedback = $('material-feedback');
  feedback.hidden = supported.length === files.length;
  feedback.textContent = feedback.hidden ? '' : '部分文件未添加。请选择图片、PDF 或 Excel。';
  renderAttachments();
}
$('chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!send($('input').value, stagedFiles)) return;
  stagedFiles = [];
  $('input').value = '';
  renderAttachments();
});
$('input').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault();
    $('chat-form').requestSubmit();
  }
});
$('input').addEventListener('input', updateSendButton);
resetDemo();

