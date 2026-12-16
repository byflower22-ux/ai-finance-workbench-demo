const expenseTypes = {
  固定人工: ['员工培训费', '工资', '部门团建', '职工服装费', '社保公积金', '员工福利费', '招聘费'],
  开课成本: ['会务费', '老师差旅费', '合作咨询费', '游学', '场地租赁费', '学员差旅费', '课程拍摄费', '拓展', '开课物资', '教务差旅费', '其他支出', '老师课酬', '参观交流'],
  差旅: ['交通', '住宿'],
  日常运营: ['业务招待', '办公用品', '房租', '物业费', '房租及物业费'],
};

const allocationColumns = [
  ['allocationProject', '项目', 'text', 'applicationType', 'project'],
  ['allocationPerson', '分摊人'], ['allocationDepartment', '分摊人部门'],
  ['team', '费用承担团队'], ['budget', '预算余额', 'number'],
  ['amount', '分摊金额（人民币）', 'number'],
  ['laborTax', '劳务个税（元）', 'number', 'serviceFee', '是'],
  ['foreignAmount', '金额（外币）', 'number', 'overseas', '是'],
  ['allocationReason', '事由'],
];


function totalExpenseAmounts(values) {
  const amounts = values.filter((value) => value !== '' && value != null).map(Number).filter(Number.isFinite);
  return amounts.length ? amounts.reduce((cents, value) => cents + Math.round(value * 100), 0) / 100 : null;
}

function initialExpenseGroups(draft) {
  const materials = draft.files.filter((name) => name !== taxiFile);
  const group = {
    category:draft.category, expense:draft.kind === 'taxi' ? '交通' : draft.expense,
    allocations:[{
      amount:draft.amount, team:financePeople[draft.applicant]?.team ?? draft.team, budget:teamBudgets[financePeople[draft.applicant]?.team],
      allocationPerson:draft.allocationPerson ?? draft.applicant,
      allocationDepartment:draft.allocationDepartment ?? draft.department,
      allocationReason:draft.allocationReason ?? draft.purpose,
    }],
    invoices:draft.files.includes(taxiFile) ? [{
      number:'DEMO-INV-001', type:'电子普通发票', amount:demoExpenses.taxi, seller:'示例出行服务公司',
buyer:draft.company || financeCompanies[0], date:draft.expenseDate, tax:0, rate:'0%', verification:'待核验', fileName:taxiFile, sampleImage:true,
    }] : [],
    attachments:materials.map((name) => ({name, type:name === contractFile ? '合同' : '其他说明材料'})),
  };
  if (draft.kind === 'rent' && draft.usingSample && draft.amount === demoRentTotal) {
    return [
      {...group, expense:'房租', allocations:[{...group.allocations[0], amount:demoExpenses.rent}]},
      {...group, expense:'物业费', allocations:[{...group.allocations[0], amount:demoExpenses.property}], attachments:[], invoices:[]},
    ];
  }
  return [group];
}

function readExpenseGroups(form) {
  return [...form.querySelectorAll('.expense-group')].map((group) => {
    const read = (root) => Object.fromEntries([...root.querySelectorAll('[data-expense-field]')]
      .map((input) => [input.dataset.expenseField, input.value.trim()]));
    return {
      ...read(group.querySelector('.expense-type-fields')),
      allocations:[...group.querySelectorAll('.allocation-entry')].map((row) => ({...read(row), autoAllocation:row.dataset.autoAllocation === 'true'})),
      invoices:form.elements.hasInvoice.value === '否' ? [] : group.readInvoices(),
      attachments:[...group.querySelectorAll('[data-attachment-name]')].map((row) => ({name:row.dataset.attachmentName, type:row.dataset.attachmentType})),
    };
  });
}

function expenseGroupErrors(draft) {
  const issues = [];
  const groups = draft.expenseGroups;
  if (!groups.length) return [{name:'add-expense-type', label:'费用明细', message:'请添加费用类型'}];
  function required(name, label, value, positive = false) {
    if (String(value ?? '').trim() === '') issues.push({name, label, message:`请填写${label}`});
    else if (positive && !(Number(value) > 0)) issues.push({name, label, message:`${label}须大于 0`});
  }
  const invoiceNumbers = new Set();
  groups.forEach((group, index) => {
    const key = `expense-${index}`;
    required(`${key}-category`, '类型', group.category);
    required(`${key}-expense`, '子类型', group.expense);
    if (!group.allocations.length) issues.push({name:`${key}-add-allocation`, label:'费用分摊', message:'请添加分摊'});
    group.allocations.forEach((row, rowIndex) => {
      for (const [name, label, , condition, expected] of allocationColumns) {
        if (name === 'budget' || (condition && (condition === 'applicationType' ? applicationType(draft) : draft[condition]) !== expected)) continue;
        required(`${key}-allocation-${rowIndex}-${name}`, label, row[name], ['amount','foreignAmount'].includes(name));
      }
      if (applicationType(draft) === 'project' && row.allocationProject && !documentProjects(draft.project).includes(row.allocationProject)) {
        issues.push({name:`${key}-allocation-${rowIndex}-allocationProject`, label:'项目', message:'请选择本单关联项目'});
      }
    });
    if (draft.hasInvoice === '是' && !group.invoices.length) {
      issues.push({name:`${key}-add-invoice`, label:'发票', message:'请添加本费用类型的发票'});
    }
    if (draft.hasInvoice !== '是') return;
    group.invoices.forEach((invoice, invoiceIndex) => {
      const name = key + '-invoice-' + invoiceIndex;
      const problems = invoiceIssues(invoice).map(([, message]) => message);
      if (invoice.number && invoiceNumbers.has(invoice.number)) problems.push('此发票已在本单中使用');
      if (invoice.number) invoiceNumbers.add(invoice.number);
      if (problems.length) issues.push({name, label:'发票', message:problems.join('；')});
    });
  });
  return issues;
}

function laborPersonalTax(amount) {
  if (amount <= 800) return 0;
  const taxable = amount <= 4000 ? amount - 800 : amount * 0.8;
  if (taxable <= 20000) return taxable * 0.2;
  if (taxable <= 50000) return taxable * 0.3 - 2000;
  return taxable * 0.4 - 7000;
}

function syncAllocationRow(row, form, projects, editable) {
  const control = (name) => row.querySelector('[data-expense-field="' + name + '"]');
  const updateOptions = (select, items) => {
    if (select.options.length === items.length + 1 && items.every((item, index) => select.options[index + 1].value === item)) return;
    const selected = select.value;
    select.replaceChildren(new Option('请选择', ''), ...items.map((item) => new Option(item)));
    select.value = items.includes(selected) ? selected : '';
  };
  const projectMode = form.elements.applicationType.value === 'project';
  const project = control('allocationProject');
  updateOptions(project, projects);
  const owner = control('allocationPerson');
  const person = financePeople[owner.value];
  const team = control('team');
  const allowedTeams = projectMode ? financeProjects[project.value]?.teams ?? [] : person ? [person.team] : [];
  updateOptions(team, allowedTeams);
  if (!projectMode) team.value = person?.team ?? '';
  const locked = !projectMode && row.dataset.autoAllocation === 'true';
  if (editable) {
    owner.disabled = locked;
    row.querySelector('.expense-remove').hidden = locked;
  }
  team.disabled = !editable || !projectMode || !project.value;
  control('allocationDepartment').value = person?.department ?? '';
  const balance = teamBudgets[team.value];
  control('budget').value = Number.isFinite(balance) ? balance : '';

  const foreign = control('foreignAmount');
  const amount = control('amount');
  const overseas = form.elements.overseas.value === '是';
  const exchangeRate = exchangeRates[form.elements.currency.value];
  if (editable && overseas !== (row.dataset.overseas === 'true')) {
    if (overseas) row.dataset.domesticAmount = amount.value;
    else if (row.dataset.domesticAmount !== undefined) amount.value = row.dataset.domesticAmount;
    row.dataset.overseas = String(overseas);
  }
  amount.readOnly = !editable || overseas;
  foreign.readOnly = !editable || !exchangeRate;
  if (overseas && editable) {
    amount.value = foreign.value !== '' && exchangeRate ? (Number(foreign.value) * exchangeRate).toFixed(2) : '';
  }
  const tax = control('laborTax');
  tax.readOnly = true;
  if (editable && form.elements.serviceFee?.value === '是') {
    tax.value = amount.value === '' ? '' : laborPersonalTax(Number(amount.value)).toFixed(2);
  }
}

function expenseDetailsCard(draft, editable) {
  const groups = element('div', 'expense-groups');
  const total = element('p', 'application-total');
  const card = applicationCard(2, '费用明细', groups, total);
  let nextGroup = 0;
  const refresh = () => {
    const form = card.closest('form');
    if (form) updateApplicationFields(form);
    [...groups.children].forEach((group, index) => {
      if (form) group.syncAllocations(form);
      const prefix = `expense-${index}`;
      for (const input of group.querySelectorAll('.expense-type-fields [data-expense-field]')) input.name = `${prefix}-${input.dataset.expenseField}`;
      [...group.querySelectorAll('.allocation-entry')].forEach((row, rowIndex) => {
        row.cells[0].textContent = rowIndex + 1;
        for (const input of row.querySelectorAll('[data-expense-field]')) {
          input.name = prefix + '-allocation-' + rowIndex + '-' + input.dataset.expenseField;
        }
      });
      for (const control of group.querySelectorAll('[data-invoice-issue]')) {
        control.name = prefix + '-invoice-' + control.dataset.invoiceIssue;
      }
      for (const action of group.querySelectorAll('[data-expense-action]')) action.name = `${prefix}-${action.dataset.expenseAction}`;
      const amount = totalExpenseAmounts([...group.querySelectorAll('.allocation-entry [data-expense-field=amount]')].map((input) => input.value));
      group.querySelector('.expense-group-total').textContent = `类型金额（人民币） ${money(amount)}`;
      for (const [i, label, selector] of [[0,'项目/团队分摊','.allocation-entry'],[1,'发票','.invoice-entry'],[2,'附件','[data-attachment-name]']]) {
        group.querySelectorAll('.expense-tab')[i].textContent = `${label}（${group.querySelectorAll(selector).length}）`;
      }
      group.querySelector('.expense-allocation-action').textContent = form?.elements.applicationType.value === 'project' ? '＋ 选择项目' : '＋ 添加分摊';
      const invoiceTab = group.querySelectorAll('.expense-tab')[1];
      invoiceTab.hidden = form?.elements.hasInvoice.value === '否';
      if (invoiceTab.hidden && invoiceTab.getAttribute('aria-pressed') === 'true') group.querySelector('.expense-tab').click();
    });
    const amount = totalExpenseAmounts([...groups.querySelectorAll('.allocation-entry [data-expense-field=amount]')].map((input) => input.value));
    total.textContent = `合计（人民币） ${money(amount)}`;
    const heading = card.closest('.application-detail-page')?.querySelector('.application-heading-amount strong');
    if (heading) heading.textContent = amount === null ? '—' : `¥${money(amount)}`;
  };
  const changed = () => {
    refresh();
    card.dispatchEvent(new Event('input', {bubbles:true}));
  };

  function buildGroup(data) {
    const groupId = nextGroup++;
    const group = element('details', 'expense-group');
    group.open = true;
    const summary = element('summary', 'expense-group-summary');
    const heading = element('strong');
    summary.append(heading, element('span', 'expense-group-total'));
    const typeFields = fieldGroup(selectField('类型', '', data.category, [['','请选择'], ...Object.keys(expenseTypes)]), selectField('子类型', '', '', []));
    typeFields.classList.add('expense-type-fields');
    const [type, subtype] = typeFields.querySelectorAll('select');
    type.dataset.expenseField = 'category';
    subtype.dataset.expenseField = 'expense';
    const setSubtype = (value) => {
      const choices = [...new Set([...(expenseTypes[type.value] ?? []), ...(value ? [value] : [])])];
      subtype.replaceChildren(...selectField('子类型', '', value, [['','请选择'], ...choices]).querySelector('select').options);
      subtype.value = value;
      heading.textContent = [type.value, subtype.value].filter(Boolean).join('－') || '新费用类型';
    };
    setSubtype(data.expense ?? '');
    type.addEventListener('change', () => { setSubtype(''); changed(); });
    subtype.addEventListener('change', () => { heading.textContent = [type.value, subtype.value].filter(Boolean).join('－'); changed(); });

    function allocationEditor(columns, rows) {
      const wrap = applicationTable(['序号', ...columns.map((column) => column[1]), ...(editable ? ['操作'] : [])], []);
      const table = wrap.querySelector('table');
      const body = table.tBodies[0];
      body.replaceChildren();
      [...table.tHead.rows[0].cells].slice(1).forEach((cell, index) => {
        const condition = columns[index]?.slice(3);
        if (condition?.length) [cell.dataset.showWhen, cell.dataset.showValue] = condition;
      });
      function addRow(values = {}) {
        const row = body.insertRow();
        row.className = 'allocation-entry';
        row.dataset.autoAllocation = String(Boolean(values.autoAllocation));
        row.insertCell();
        for (const [name, label, inputType, condition, expected] of columns) {
          const cell = row.insertCell();
          if (condition) {
            cell.dataset.showWhen = condition;
            cell.dataset.showValue = expected;
          }
          const choices = name === 'allocationPerson' ? Object.keys(financePeople) : [];
          const isSelect = ['allocationProject', 'allocationPerson', 'team'].includes(name);
          const input = isSelect ? selectField(label, '', values[name], [['','请选择'], ...new Set([...choices, ...(values[name] ? [values[name]] : [])])]).querySelector('select')
            : field(label, '', values[name], inputType).querySelector('input');
          input.dataset.expenseField = name;
          input.setAttribute('aria-label', label);
          if (['budget','verification','allocationDepartment'].includes(name)) input.readOnly = true;
          cell.append(input);
        }
        if (editable) row.insertCell().append(button('删除', 'expense-remove', () => { row.remove(); changed(); }));
        return row;
      }
      rows.forEach(addRow);
      return {wrap, addRow};
    }

    const allocations = allocationEditor(allocationColumns, data.allocations);
    const allocationPanel = element('div');
    const allocationActions = element('div', 'expense-panel-actions');
    const addAllocation = button('＋ 添加分摊', 'secondary expense-allocation-action', () => {
      const form = card.closest('form');
      const project = form.elements.project;
      const isProject = form.elements.applicationType.value === 'project';
      if (isProject) {
        const picks = documentProjects(project.value);
        if (!picks.length) {
          project.parentElement.querySelector('button')?.focus();
          return;
        }
        openApplicationPicker('选择分摊项目', ['项目名称', '项目编号'], picks.map((name) => [name, name, financeProjects[name].code]), [],
          (selected) => {
            for (const name of selected) allocations.addRow({allocationProject:name});
            changed();
          }, true);
        return;
      }
      allocations.addRow();
      changed();
    });
    addAllocation.dataset.expenseAction = 'add-allocation';
    addAllocation.hidden = !editable;
    allocationActions.append(typeFields, addAllocation);
    allocationPanel.append(allocationActions, allocations.wrap);

    const {panel:invoicePanel, read:readInvoices} = buildInvoicePanel(data.invoices, editable, card, changed);
    group.readInvoices = readInvoices;

    const attachments = element('div', 'expense-attachments');
    for (const label of ['合同', '其他说明材料']) {
      const section = element('section', 'expense-attachment-category');
      const list = element('ul', 'expense-file-list');
      const appendFile = (name) => {
        if ([...list.children].some((row) => row.dataset.attachmentName === name)) return;
        const row = element('li', '', name);
        row.dataset.attachmentName = name;
        row.dataset.attachmentType = label;
        if (editable) row.append(button('移除', 'expense-remove', () => { row.remove(); changed(); }));
        list.append(row);
      };
      data.attachments.filter((file) => file.type === label).forEach((file) => appendFile(file.name));
      section.append(element('h4', '', label), list);
      if (editable) {
        const files = element('input');
        files.type = 'file';
        files.multiple = true;
        files.hidden = true;
        files.addEventListener('change', () => {
          for (const file of files.files) appendFile(file.name);
          files.value = '';
          changed();
        });
        section.append(button('＋ 上传材料', 'secondary', () => files.click()), files);
      }
      attachments.append(section);
    }
    const panels = expensePanels([['项目/团队分摊',allocationPanel], ['发票',invoicePanel], ['附件',attachments]], groupId);
    group.syncAllocations = (form) => {
      const projectMode = form.elements.applicationType.value === 'project';
      const projects = documentProjects(form.elements.project.value);
      const validType = Boolean(type.value && subtype.value);
      const hasAllocations = group.querySelector('.allocation-entry');
      addAllocation.disabled = !validType;
      if (editable && validType && !projectMode && !hasAllocations) {
        allocations.addRow({allocationPerson:draft.applicant, autoAllocation:true});
      }
      for (const row of group.querySelectorAll('.allocation-entry')) {
        syncAllocationRow(row, form, projects, editable);
      }
    };
    group.append(summary);
    if (editable) group.append(button('删除费用类型', 'expense-remove expense-group-remove', () => { group.remove(); changed(); }));
    group.append(panels);
    return group;
  }
  (draft.expenseGroups ?? initialExpenseGroups(draft)).forEach((group) => groups.append(buildGroup(group)));
  if (editable) {
    const add = button('＋ 添加费用类型', 'secondary expense-add', () => {
      const group = buildGroup({category:'', expense:'', allocations:[], invoices:[], attachments:[]});
      groups.append(group);
      changed();
      group.querySelector('[data-expense-field=category]').focus();
    });
    add.name = 'add-expense-type';
    card.querySelector('.application-card-header').append(add);
  }
  return {card, refresh};
}
