const financePeople = {
  演示用户: {department:'行政部', team:'行政支持组', bank:'示例银行深圳分行', account:'DEMO-BX-001'},
  教学演示员: {department:'教学运营部', team:'教学运营组', bank:'示例商业银行东区支行', account:'DEMO-BX-002'},
  项目演示员: {department:'项目管理部', team:'项目支持组', bank:'示例汇通银行西区支行', account:'DEMO-BX-003'},
  财务演示员: {department:'财务部', team:'财务共享组', bank:'示例联合银行南区支行', account:'DEMO-BX-004'},
};

const financeCompanies = ['示例科技有限公司', '示例管理咨询有限公司'];
const financeBanks = [...new Set(Object.values(financePeople).map(({bank}) => bank))];
const demoExpenses = {rent:18400, property:760, taxi:42};
const demoRentTotal = demoExpenses.rent + demoExpenses.property;
const teamBudgets = {行政支持组:54000, 教学运营组:72000, 班级服务组:33000, 项目支持组:61000, 财务共享组:29000, 市场推广组:48000, 海外项目组:57000};
const financeProjects = {
  示例教学班: {code:'DEMO-PR-001', teams:['教学运营组', '班级服务组']},
  示例海外项目: {code:'DEMO-PR-002', teams:['项目支持组', '海外项目组']},
  示例公开课: {code:'DEMO-PR-003', teams:['市场推广组', '项目支持组']},
  示例区域推广: {code:'DEMO-PR-004', teams:['市场推广组']},
  示例创新项目: {code:'DEMO-PR-005', teams:['项目支持组']},
};
const exchangeRates = {JPY:0.05, SGD:5, MYR:1.75, VND:0.0003, IDR:0.00045, CNY:1, HKD:0.9, USD:7};
const loanDirectory = [
  {id:'DEMO-JK-001', recipient:'演示用户', company:financeCompanies[0], currency:'CNY', total:2700, repaid:300, daysAgo:8},
  {id:'DEMO-JK-002', recipient:'演示用户', company:financeCompanies[0], currency:'CNY', total:740, repaid:0, daysAgo:12},
  {id:'DEMO-JK-003', recipient:'演示用户', company:financeCompanies[1], currency:'HKD', total:560, repaid:160, daysAgo:19},
  {id:'DEMO-JK-004', recipient:'项目演示员', company:financeCompanies[0], currency:'CNY', total:1400, repaid:350, daysAgo:6},
].map(({daysAgo, ...loan}) => {
  const date = new Date();
  date.setDate(date.getDate() - daysAgo);
  return {...loan, date:date.toLocaleDateString('sv-SE'), balance:loan.total - loan.repaid, status:'待还款'};
});

function openApplicationPicker(label, columns, records, selected, onConfirm, searchable = false) {
  const picker = element('dialog', 'application-picker');
  picker.setAttribute('aria-label', label);
  const selection = new Set(selected);
  const search = element('input', 'picker-search');
  search.type = 'search';
  search.placeholder = '按名称或编号搜索';
  search.setAttribute('aria-label', '搜索');
  const results = element('div');
  const confirm = button('确定', 'primary', () => {
    onConfirm([...selection]);
    picker.close();
  });
  function renderResults() {
    const keyword = search.value.trim().toLowerCase();
    const rows = records.filter(([, ...cells]) => cells.join(' ').toLowerCase().includes(keyword));
    const checkboxes = rows.map(([id, ...cells]) => {
      const box = element('input');
      box.type = 'checkbox';
      box.checked = selection.has(id);
      box.setAttribute('aria-label', '选择 ' + cells[0]);
      return [box, ...cells];
    });
    const all = element('input');
    all.type = 'checkbox';
    all.setAttribute('aria-label', '全选');
    all.disabled = !rows.length;
    const updateAll = () => {
      const checked = checkboxes.filter(([box]) => box.checked).length;
      all.checked = rows.length > 0 && checked === rows.length;
      all.indeterminate = checked > 0 && checked < rows.length;
    };
    checkboxes.forEach(([box], index) => box.addEventListener('change', () => {
      const id = rows[index][0];
      if (box.checked) selection.add(id);
      else selection.delete(id);
      updateAll();
    }));
    all.addEventListener('change', () => {
      checkboxes.forEach(([box]) => { box.checked = all.checked; box.dispatchEvent(new Event('change')); });
    });
    updateAll();
    const table = applicationTable(['选择', ...columns], checkboxes, '没有可选记录');
    table.querySelector('th').replaceChildren(all);
    results.replaceChildren(table);
  }
  search.addEventListener('input', renderResults);
  const footer = element('div', 'form-actions picker-actions');
  footer.append(button('取消', 'secondary', () => picker.close()), confirm);
  picker.append(element('h2', '', label));
  if (searchable) picker.append(search);
  picker.append(results, footer);
  picker.addEventListener('close', () => picker.remove(), {once:true});
  document.body.append(picker);
  renderResults();
  picker.showModal();
}

const loanColumns = ['借款单编号', '主体公司', '状态', '币种', '总借款金额', '已还款金额', '剩余欠款金额', '实际借款时间'];
const loanCells = (loan) => [loan.id, loan.company, loan.status, loan.currency, money(loan.total), money(loan.repaid), money(loan.balance), loan.date];

function readLoanOffsets(form) {
  return [...form.querySelectorAll('[data-loan-id]')].map((input) => ({id:input.dataset.loanId, amount:input.value}));
}

function loanOffsetFields(draft, editable) {
  const section = element('div', 'loan-offset-details');
  const debt = element('p', 'loan-debt');
  const table = element('div');
  const total = element('p', 'application-total');
  let saved = draft.loanOffsets ?? [];
  let recipient = draft.payee;
  const eligibleLoans = () => loanDirectory.filter((loan) => loan.recipient === recipient);
  const add = button('选择借款单', 'secondary', () => {
    const previous = new Map(readLoanOffsets(section).map(({id, amount}) => [id, amount]));
    openApplicationPicker('选择借款单', loanColumns, eligibleLoans().map((loan) => [loan.id, ...loanCells(loan)]),
      [...previous.keys()], (ids) => {
        saved = ids.map((id) => ({id, amount:previous.get(id) ?? ''}));
        render();
        section.dispatchEvent(new Event('input', {bubbles:true}));
      });
  });
  add.name = 'loanOffsets';
  add.hidden = !editable;
  const updateTotal = () => {
    const totals = {};
    for (const {id, amount} of readLoanOffsets(section)) {
      const loan = loanDirectory.find((item) => item.id === id);
      totals[loan.currency] = (totals[loan.currency] ?? 0) + Math.round(Math.max(0, Number(amount)) * 100);
    }
    total.textContent = '本次累计冲抵　' + (Object.entries(totals).map(([currency, cents]) => currency + ' ' + money(cents / 100)).join(' / ') || '0.00');
  };
  function render() {
    const loans = eligibleLoans();
    const debts = {};
    for (const loan of loans) debts[loan.currency] = (debts[loan.currency] ?? 0) + loan.balance;
    debt.textContent = '领款人当前剩余欠款　' + (Object.entries(debts).map(([code, amount]) => code + ' ' + money(amount)).join(' / ') || '暂无未还借款');
    const rows = saved.flatMap(({id, amount}) => {
      const loan = loans.find((item) => item.id === id);
      if (!loan) return [];
      const input = field('', 'loan-' + id, amount, 'number').querySelector('input');
      input.dataset.loanId = id;
      input.min = '0';
      input.max = String(loan.balance);
      input.readOnly = !editable;
      input.setAttribute('aria-label', id + ' 本次抵冲金额');
      const row = [...loanCells(loan), input];
      if (editable) row.push(button('删除', 'expense-remove', () => {
        saved = readLoanOffsets(section).filter((entry) => entry.id !== id);
        render();
        section.dispatchEvent(new Event('input', {bubbles:true}));
      }));
      return [row];
    });
    table.replaceChildren(applicationTable([...loanColumns, '本次抵冲金额', ...(editable ? ['操作'] : [])], rows, '暂未选择借款单'));
    updateTotal();
  }
  section.updateRecipient = (name) => {
    if (name === recipient) return;
    recipient = name;
    saved = [];
    render();
  };
  section.append(debt, add, table, total);
  section.addEventListener('input', updateTotal);
  render();
  return section;
}

function loanOffsetErrors(draft) {
  if (draft.kind === 'rent' || draft.loanOffset !== '是') return [];
  if (!draft.loanOffsets?.length) return [{name:'loanOffsets', label:'借款单', message:'请选择借款单'}];
  const errors = [];
  let cnyCents = 0;
  for (const {id, amount} of draft.loanOffsets) {
    const loan = loanDirectory.find((item) => item.id === id && item.recipient === draft.payee);
    const value = Number(amount);
    const label = '本次抵冲金额';
    const name = 'loan-' + id;
    if (!loan) {
      errors.push({name:'loanOffsets', label:'借款单', message:'请重新选择领款人的未还借款单'});
    } else if (!(value > 0) || value > loan.balance) {
      errors.push({name, label, message:'请填写大于 0 且不超过剩余欠款的金额'});
    } else {
      cnyCents += Math.round(value * exchangeRates[loan.currency] * 100);
    }
  }
  const groups = draft.expenseGroups ?? initialExpenseGroups(draft);
  const amount = totalExpenseAmounts(groups.flatMap((group) => group.allocations.map((row) => row.amount)));
  if (amount !== null && cnyCents > Math.round(amount * 100)) {
    errors.push({name:'loanOffsets', label:'冲抵金额', message:'累计冲抵折合人民币不能超过本次报销金额'});
  }
  return errors;
}
