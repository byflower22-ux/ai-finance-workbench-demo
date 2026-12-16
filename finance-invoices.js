const invoiceColumns = [
  ['number', '发票号码'], ['type', '发票类型'], ['amount', '价税合计（元）'],
  ['rate', '税率'], ['tax', '税额'], ['seller', '开票公司'],
  ['buyer', '购买方主体'], ['buyerTaxNo', '购买方税号'], ['date', '开票日期'],
  ['verification', '核验结果'],
];
const invoiceTypes = ['电子普通发票', '增值税专用发票'];
const ocrInvoiceExtensions = /\.(jpe?g|png|pdf)$/i;
const invoiceImageExtensions = /\.(avif|bmp|gif|heic|heif|jpe?g|png|svg|webp)$/i;
const invoiceFileExtensions = /\.(pdf|ofd)$/i;

function invoiceIssues(invoice) {
  const issues = [];
  for (const [name, label] of [['number','发票号码'], ['type','发票类型'], ['seller','开票公司'],
    ['buyer','购买方主体'], ['date','开票日期'], ['fileName','发票影像']]) {
    if (!String(invoice[name] ?? '').trim()) issues.push([name, '请填写' + label]);
  }
  const amount = String(invoice.amount ?? '');
  const tax = String(invoice.tax ?? '');
  if (!/^\d+(\.\d{1,2})?$/.test(amount) || !(Number(amount) > 0)) issues.push(['amount', '价税合计须大于 0，最多两位小数']);
  if (!/^\d+(\.\d{1,2})?$/.test(tax) || Number(tax) > Number(amount)) issues.push(['tax', '税额须在 0 和价税合计之间，最多两位小数']);
  return issues;
}

function invoiceDialog(title) {
  const dialog = element('dialog', 'invoice-dialog');
  const header = element('header', 'invoice-dialog-header');
  const heading = element('h2', '', title);
  const close = button('×', 'plain invoice-dialog-close', () => dialog.close());
  close.setAttribute('aria-label', '关闭');
  header.append(heading, close);
  dialog.setAttribute('aria-label', title);
  dialog.append(header);
  dialog.addEventListener('close', () => dialog.remove(), {once:true});
  document.body.append(dialog);
  return dialog;
}

function invoiceEditor(title, confirmText, fields, onSubmit) {
  const dialog = invoiceDialog(title);
  const form = element('form', 'invoice-editor');
  form.noValidate = true;
  const footer = element('div', 'form-actions invoice-dialog-actions');
  const confirm = element('button', 'primary', confirmText);
  confirm.type = 'submit';
  footer.append(button('取消', 'secondary', () => dialog.close()), confirm);
  form.append(fields, footer);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const issues = onSubmit();
    markApplicationErrors(form, issues.map(([name, message]) => ({name, message})), Boolean(issues.length));
    if (!issues.length) dialog.close();
  });
  dialog.append(form);
  dialog.showModal();
}

function invoiceUpload(labelText, name, accept, filename = '', multiple = false) {
  const label = element('label', 'wide invoice-upload', labelText);
  const input = element('input');
  input.name = name;
  input.type = 'file';
  input.accept = accept;
  input.multiple = multiple;
  label.append(input);
  if (filename) label.append(element('small', 'invoice-filename', '当前影像　' + filename));
  return {label, input};
}

function editInvoice(invoice, buyer, isDuplicate, onSave) {
  const current = invoice ?? {};
  const fields = fieldGroup(
    field('发票号码', 'number', current.number),
    field('开票公司', 'seller', current.seller),
    selectField('发票类型', 'type', current.type ?? invoiceTypes[0], [...new Set([...invoiceTypes, ...(current.type ? [current.type] : [])])]),
    field('开票日期', 'date', current.date, 'date'),
    field('购买方主体', 'buyer', current.buyer ?? buyer),
    field('购买方税号', 'buyerTaxNo', current.buyerTaxNo),
    field('价税合计（元）', 'amount', current.amount, 'number'),
    field('税额', 'tax', current.tax, 'number'),
  );
  const upload = invoiceUpload('发票影像', 'fileName', 'image/*,.pdf,.ofd', current.fileName);
  fields.append(upload.label);
  invoiceEditor(invoice ? '编辑发票 · ' + invoice.number : '手工录入发票', '确认并关闭', fields, () => {
    const values = Object.fromEntries([...fields.querySelectorAll('input:not([type=file]), select')].map((input) => [input.name, input.value.trim()]));
    const file = upload.input.files[0];
    const next = {...current, ...values, source:'manual', verification:'待核验',
      file:file ?? current.file, fileName:file?.name ?? current.fileName, sampleImage:!file && current.sampleImage};
    const issues = invoiceIssues(next);
    if (file && !invoiceImageExtensions.test(file.name) && !invoiceFileExtensions.test(file.name)) {
      issues.push(['fileName','请上传图片、PDF 或 OFD 发票影像']);
    }
    if (next.number && isDuplicate(next.number)) issues.push(['number','同一申请单内不能重复使用相同发票号码']);
    if (issues.length) return issues;
    const gross = Number(next.amount);
    const net = gross - Number(next.tax);
    next.rate = net > 0 ? (Number(next.tax) / net * 100).toFixed(2) + '%' : '—';
    onSave(next);
    return [];
  });
}

let nextOcrInvoiceNumber = 1;
function recognizeInvoices(buyer, onSave) {
  const upload = invoiceUpload('发票影像', 'ocrFiles', '.jpg,.jpeg,.png,.pdf', '', true);
  const fields = fieldGroup(upload.label);
  fields.append(element('p', 'wide invoice-hint', '支持同时上传多张 JPG、PNG 或 PDF。原型使用示例票面数据和模拟核验结果。'));
  invoiceEditor('OCR 识别发票', '开始识别', fields, () => {
    const files = [...upload.input.files];
    if (!files.length) return [['ocrFiles','请先选择发票影像']];
    if (files.some((file) => !ocrInvoiceExtensions.test(file.name))) return [['ocrFiles','OCR 仅支持 JPG、PNG 或 PDF 发票影像']];
    onSave(files.map((file) => ({
      number:'OCR-DEMO-' + String(nextOcrInvoiceNumber++).padStart(4, '0'), source:'ocr',
      type:invoiceTypes[0], seller:'示例销方', buyer:buyer || '示例科技有限公司',
      date:new Date().toLocaleDateString('sv-SE'), amount:1000, rate:'6.00%', tax:56.60,
      verification:file.name.toLowerCase().includes('fail') ? '模拟核验失败' : '模拟核验通过',
      fileName:file.name, file,
    })));
    return [];
  });
}

function showInvoicePreview(invoice) {
  const dialog = invoiceDialog('发票影像 · ' + invoice.number);
  dialog.classList.add('invoice-preview');
  dialog.append(element('p', 'invoice-filename', invoice.fileName || '未上传发票影像'));
  if (invoice.file) {
    const url = URL.createObjectURL(invoice.file);
    const open = element('a', 'card-link', '打开原文件');
    open.href = url;
    open.target = '_blank';
    open.rel = 'noopener';
    dialog.append(open);
    if (/\.pdf$/i.test(invoice.fileName)) {
      const pdf = element('iframe');
      pdf.title = 'PDF 发票影像';
      pdf.src = url;
      dialog.append(pdf);
    } else if (invoiceImageExtensions.test(invoice.fileName)) {
      const image = element('img');
      image.alt = invoice.fileName;
      image.src = url;
      dialog.append(image);
    }
    dialog.addEventListener('close', () => URL.revokeObjectURL(url), {once:true});
  } else if (invoice.sampleImage) {
    const paper = element('section', 'sample-invoice');
    paper.append(element('h3', '', '电子发票示例'));
    const fields = element('dl');
    for (const [label, value] of [['发票号码',invoice.number],['开票日期',invoice.date],['开票公司',invoice.seller],
      ['购买方主体',invoice.buyer],['价税合计（元）',money(Number(invoice.amount))],['税额',money(Number(invoice.tax))]]) {
      fields.append(element('dt', '', label), element('dd', '', value));
    }
    paper.append(fields);
    dialog.append(paper);
  } else if (invoice.fileName) {
    dialog.append(element('p', 'invoice-hint', '此票未保存原文件。可在编辑发票时重新上传影像。'));
  }
  dialog.showModal();
}

function buildInvoicePanel(initial, editable, card, changed) {
  const invoices = initial.map((invoice) => ({...invoice}));
  const panel = element('div', 'expense-invoices');
  const toolbar = element('div', 'expense-panel-actions invoice-toolbar');
  toolbar.append(element('span', 'invoice-hint', '当前费用类型的发票信息'));
  const tableHost = element('div', 'invoice-table-host');
  const formBuyer = () => card.closest('form').elements.company.value;
  const edit = (invoice) => editInvoice(invoice, formBuyer(), (number) => {
    return readExpenseGroups(card.closest('form')).flatMap((group) => group.invoices)
      .some((other) => other !== invoice && other.number === number);
  }, (saved) => {
    if (invoice) invoices.splice(invoices.indexOf(invoice), 1, saved);
    else invoices.push(saved);
    render();
    changed();
  });
  if (editable) {
    toolbar.append(button('OCR 识别', 'secondary', () => recognizeInvoices(formBuyer(), (recognized) => {
      invoices.push(...recognized);
      render();
      changed();
    })));
    const manual = button('＋ 手工录入', 'secondary', () => edit());
    manual.dataset.expenseAction = 'add-invoice';
    toolbar.append(manual);
  }
  function render() {
    const rows = invoices.map((invoice, index) => {
      const actions = element('div', 'invoice-row-actions');
      const preview = button('预览', 'expense-remove', () => showInvoicePreview(invoice));
      preview.setAttribute('aria-label', '预览发票 ' + invoice.number);
      actions.append(preview);
      if (editable && invoice.source !== 'ocr') {
        const update = button('编辑', 'expense-remove', () => edit(invoice));
        update.setAttribute('aria-label', '编辑发票 ' + invoice.number);
        actions.append(update);
      }
      if (editable) {
        const remove = button('删除', 'expense-remove', () => {
          invoices.splice(invoices.indexOf(invoice), 1);
          render();
          changed();
        });
        remove.setAttribute('aria-label', '删除发票 ' + invoice.number);
        actions.append(remove);
      }
      const cells = invoiceColumns.map(([key]) => {
        const value = invoice[key];
        if (key === 'amount' || key === 'tax') return value === '' || value == null ? '—' : money(Number(value));
        if (key === 'verification') {
          const status = /失败/.test(value ?? '') ? 'failed' : /通过|成功/.test(value ?? '') ? 'passed' : 'pending';
          return element('span', 'invoice-status ' + status, value || '待核验');
        }
        return value || '—';
      });
      return [String(index + 1), ...cells, actions];
    });
    const tableWrap = applicationTable(['序号', ...invoiceColumns.map(([, label]) => label), '操作'], rows, '尚未添加发票');
    tableWrap.querySelectorAll('tbody tr').forEach((row, index) => {
      if (!invoices[index]) return;
      row.className = 'invoice-entry';
      row.lastElementChild.className = 'invoice-action-cell';
      row.querySelector('button').dataset.invoiceIssue = String(index);
    });
    tableWrap.querySelector('thead th:last-child').className = 'invoice-action-cell';
    const footer = tableWrap.querySelector('table').createTFoot().insertRow();
    for (const [index, [key]] of [['序号'], ...invoiceColumns, ['操作']].entries()) {
      const cell = footer.insertCell();
      if (index === 0) cell.textContent = '合计';
      if (key === 'amount' || key === 'tax') cell.textContent = money(totalExpenseAmounts(invoices.map((invoice) => invoice[key])) ?? 0);
    }
    tableHost.replaceChildren(tableWrap);
  }
  panel.append(toolbar, tableHost);
  render();
  return {panel, read:() => [...invoices]};
}
