const approvalStates = {
  approved:['同意', '✓'], rejected:['驳回', '×'], active:['审批中', '•••'],
  pending:['未审批', '◷'], copied:['抄送', '➤'], transferred:['转审', '↪'], added:['加签', '+'],
};

function applicationDetailTabs(entries, prefix, className) {
  const tabs = element('div', className);
  const bar = element('div', 'record-tab-bar');
  bar.setAttribute('role', 'tablist');
  bar.setAttribute('aria-label', prefix === 'record' ? '单据详情' : '费用类型明细');
  const controls = entries.map(([label, panel], index) => {
    const control = button(label, '', () => select(index));
    control.id = prefix + '-tab-' + index;
    panel.id = prefix + '-panel-' + index;
    control.setAttribute('role', 'tab');
    control.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', control.id);
    control.addEventListener('keydown', (event) => {
      const offsets = {ArrowLeft:-1, ArrowRight:1, Home:-index, End:entries.length - index - 1};
      if (!Object.hasOwn(offsets, event.key)) return;
      event.preventDefault();
      const next = (index + offsets[event.key] + entries.length) % entries.length;
      select(next);
      controls[next].focus();
    });
    return control;
  });
  function select(index) {
    controls.forEach((control, position) => {
      control.setAttribute('aria-selected', String(position === index));
      control.tabIndex = position === index ? 0 : -1;
      entries[position][1].hidden = position !== index;
    });
  }
  bar.append(...controls);
  tabs.append(bar, ...entries.map(([, panel]) => panel));
  select(0);
  return tabs;
}

function recordSection(title, fields) {
  const grid = element('dl', 'record-field-grid');
  for (const [label, value] of fields) {
    const field = element('div', 'record-field');
    field.append(element('dt', '', label), element('dd', '', value || '—'));
    grid.append(field);
  }
  const section = element('section', 'record-section');
  section.append(element('h3', '', title), grid);
  return section;
}

function recordExpenses(draft) {
  const groups = draft.expenseGroups ?? initialExpenseGroups(draft);
  const section = element('section', 'record-section record-expenses');
  section.append(element('h3', '', '费用明细'));
  const amounts = groups.flatMap((group) => group.allocations.map((row) => row.amount));
  const format = (value) => value == null || value === '' ? '—' : money(Number(value));
  groups.forEach((group, index) => {
    const card = element('div', 'record-expense');
    const header = element('div', 'record-expense-heading');
    header.append(element('span', '', '费用类型'),
      element('strong', '', [group.category, group.expense].filter(Boolean).join(' - ') || '费用明细'),
      element('span', '', group.allocations.length + ' 条明细 · ' + group.invoices.length + ' 张发票 · ' + group.attachments.length + ' 个附件'));
    const subtotal = element('span', 'record-expense-subtotal', '类型金额（人民币） ');
    subtotal.append(element('strong', '', format(totalExpenseAmounts(group.allocations.map((row) => row.amount)))));
    header.append(subtotal);
    const columns = allocationColumns.filter(([name, , , condition, expected]) => name !== 'budget' &&
      (!condition || (condition === 'applicationType' ? applicationType(draft) : draft[condition]) === expected));
    const rows = group.allocations.map((row) => columns.map(([name, , type]) =>
      type === 'number' ? format(row[name]) : row[name] || '—'));
    const allocations = applicationTable(columns.map(([name, label]) => name === 'allocationProject' ? '项目名称' : label), rows, '暂无费用明细');
    const {panel:invoices} = buildInvoicePanel(group.invoices, false);
    const attachments = applicationTable(['附件类型', '文件名称'], group.attachments.map(({type, name}) => [type, name]), '暂无附件');
    card.append(header, applicationDetailTabs([
      ['费用明细(' + rows.length + ')', allocations],
      ['发票(' + group.invoices.length + ')', invoices],
      ['附件(' + group.attachments.length + ')', attachments],
    ], 'record-expense-' + index, 'record-expense-tabs'));
    section.append(card);
  });
  if (!groups.length) section.append(element('p', 'record-empty', '暂无费用明细'));
  const total = element('p', 'record-total', '合计（人民币） ');
  total.append(element('strong', '', format(totalExpenseAmounts(amounts) ?? draft.amount)));
  return [section, total];
}

function submittedFormDetails(draft) {
  const rent = draft.kind === 'rent';
  const type = (applicationType(draft) === 'project' ? '项目' : '') + (rent ? '付款' : '报销');
  const basic = [['标题', title(draft)], ['申请人', draft.applicant], ['申请部门', draft.department],
    ['费用时间', draft.expenseDate], [rent ? '付款类型' : '报销类型', type], ['主体公司', draft.company],
    ['是否有发票', draft.hasInvoice]];
  if (applicationType(draft) === 'project') basic.push(['本单关联项目', draft.project]);
  basic.push(rent ? ['是否付劳务费', draft.serviceFee] : ['是否使用借款单冲抵', draft.loanOffset], ['备注', draft.purpose]);

  const recipient = rent ? [['收款方类型', draft.payeeType], ['收款单位', draft.payee]] : [['领款人', draft.payee]];
  if (rent && draft.payeeType === '链接付款') recipient.push(['付款链接', draft.paymentLink]);
  else recipient.push([rent ? '开户行' : '领款人开户行', draft.bankName], [rent ? '银行账号' : '领款人银行卡账号', draft.account]);
  recipient.push(['是否海外付款', draft.overseas]);
  if (draft.overseas === '是') recipient.push(['币种', draft.currency], ['SWIFT Code', draft.swift]);
  const panel = element('div', 'record-details');
  panel.append(recordSection('基础信息', basic), recordSection(rent ? '收款信息' : '领款信息', recipient));
  if (!rent && draft.loanOffset === '是') {
    const offsets = recordSection('借款单冲抵', []);
    const rows = (draft.loanOffsets ?? []).map(({id, amount}) => {
      const loan = loanDirectory.find((entry) => entry.id === id);
      return [...(loan ? loanCells(loan) : [id, ...Array(7).fill('—')]), money(Number(amount))];
    });
    offsets.append(applicationTable([...loanColumns, '本次抵冲金额'], rows, '暂无借款单'));
    panel.append(offsets);
  }
  panel.append(...recordExpenses(draft));
  return panel;
}

function approvalIcon(state) {
  const icon = element('span', 'approval-icon ' + state, approvalStates[state][1]);
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

function demoApprovalSteps(draft) {
  const steps = [
    ['部门审批人（DEMO-01）', 'pending'],
    ['财务审批人（DEMO-02）', 'pending'],
    ['出纳（DEMO-03）', 'pending'],
  ];
  const stage = {inApproval:0, pendingFinanceApproval:1, pendingPayment:2, paid:3}[applicationStatus(draft)] ?? -1;
  if (stage >= 0) steps.forEach((step, index) => {
    if (index < stage) step[1] = 'approved';
    else if (index === stage) step[1] = 'active';
  });
  return steps;
}

function applicationApprovalRecords(draft) {
  const panel = element('section', 'record-approval');
  const legend = element('ul', 'approval-legend');
  legend.setAttribute('aria-label', '审批状态图例');
  for (const [state, [label]] of Object.entries(approvalStates)) {
    const item = element('li');
    item.append(approvalIcon(state), element('span', '', label));
    legend.append(item);
  }
  const timeline = element('ol', 'approval-timeline');
  for (const [person, state] of demoApprovalSteps(draft)) {
    const row = element('li', 'approval-step ' + state);
    row.append(approvalIcon(state), element('span', 'approval-person', person), element('span', 'approval-state', approvalStates[state][0]));
    timeline.append(row);
  }
  panel.append(legend, timeline);
  return panel;
}

function renderSubmittedApplication(draft) {
  const page = element('div', 'page-body application-detail-page record-page');
  const header = element('header', 'record-page-heading');
  const heading = element('div', 'application-heading');
  const headingBody = element('div', 'application-heading-body');
  const meta = element('p', 'page-sub', (draft.kind === 'rent' ? '付款申请' : '报销申请') + ' · ' + (draft.erpNo || draft.id));
  meta.append(tag(draft));
  const headingTitle = element('div', 'page-title');
  headingTitle.append(element('h2', '', title(draft)));
  headingBody.append(meta, headingTitle);
  const amount = element('div', 'application-heading-amount');
  amount.append(element('span', '', '申请金额（人民币）'),
    element('strong', '', Number.isFinite(draft.amount) ? '¥' + money(draft.amount) : '—'));
  heading.append(headingBody, amount);
  header.append(button('← 返回我的申请', 'plain back-link', () => showPage('list')), heading);
  page.append(header, applicationDetailTabs([
    ['表单详情', submittedFormDetails(draft)],
    ['审批记录', applicationApprovalRecords(draft)],
  ], 'record', 'record-tabs'));
  const view = $('application-view');
  view.replaceChildren(page);
  view.scrollTop = 0;
}
