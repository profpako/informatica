'use strict';
const FlowchartEditor = (() => {
  const C = FlowchartCore;
  const menuLabels = {...C.kinds, for:'Ciclo FOR', while:'Ciclo WHILE', do:'Ciclo DO-WHILE'};
  const ioFields = {
    input: ['target', 'Variabili da leggere'],
    output: ['expression', 'Espressioni da mostrare']
  };
  const conditionField = ['condition', 'Condizione', 'Es. numero > 0', true];
  const controlFields = {
    if: [conditionField],
    while: [conditionField],
    do: [conditionField],
    for: [
      ['init', 'Inizializzazione (facoltativa)', 'Es. i = 0'],
      ['condition', 'Condizione', 'Es. i < 10', true],
      ['update', 'Incremento (facoltativo)', 'Es. i = i + 1']
    ]
  };
  const scalarTypes = C.types.map(type => [type, type]);
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const svg = (tag, attributes = {}) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  function contour(shape, width, height) {
    const half = width / 2;
    if (shape === 'decision') return svg('polygon', {points:`0,0 ${half},${height/2} 0,${height} ${-half},${height/2}`});
    if (shape === 'for') {
      const bevel = Math.min(28, width / 7);
      return svg('polygon', {points:`${-half+bevel},0 ${half-bevel},0 ${half},${height/2} ${half-bevel},${height} ${-half+bevel},${height} ${-half},${height/2}`});
    }
    if (shape === 'io') return svg('polygon',{points:`${-half+width*.075},0 ${half},0 ${half-width*.075},${height} ${-half},${height}`});
    if (shape === 'join') return svg('path',{d:`M 0 0 V ${height}`,class:'flow-join-line'});
    return svg('rect',{x:-half,y:0,width,height,rx:shape==='terminal'?height/2:3});
  }
  function endArrow(points) {
    const [x, y] = points.at(-1);
    const previous = points.findLast(([px, py]) => px !== x || py !== y);
    if (!previous) return null;
    const length = Math.hypot(x - previous[0], y - previous[1]);
    const dx = (x - previous[0]) / length, dy = (y - previous[1]) / length;
    const bx = x - 10 * dx, by = y - 10 * dy;
    return [[bx - 5 * dy, by + 5 * dx], [bx + 5 * dy, by - 5 * dx], [x, y]];
  }
  function dragPreview(group) {
    const box = group.getBBox();
    const {width, height} = group.getBoundingClientRect();
    const scale = Math.min(1, window.innerWidth * 0.45 / width);
    const preview = svg('svg', {class:'flow-drag-preview', width:width * scale, height:height * scale,
      viewBox:`${box.x} ${box.y} ${box.width} ${box.height}`, 'aria-hidden':'true'});
    const block = group.cloneNode(true);
    for (const attribute of ['transform', 'role', 'tabindex', 'data-node', 'data-owner']) block.removeAttribute(attribute);
    block.querySelectorAll('[tabindex]').forEach(part => part.removeAttribute('tabindex'));
    preview.append(block);
    document.body.append(preview);
    return preview;
  }
  function blockIcon(kind) {
    const shape = C.shapeFor(kind);
    const drawing = svg('svg', {viewBox:'-32 -2 64 36',width:44,height:26,'aria-hidden':'true',class:'flow-icon '+shape});
    drawing.append(contour(shape,56,30));
    if (shape === 'call') drawing.append(svg('path',{d:'M -23 0 V 30 M 23 0 V 30'}));
    const label = svg('text', shape === 'io' ? {x:23,y:10,'text-anchor':'end',class:'flow-io-tag'} : {x:0,y:19,'text-anchor':'middle'});
    label.textContent = ({declare:'x',input:'I',output:'O',assign:'=',if:'?',while:'↻',for:'i',do:'↻',call:'f()',return:'↵',break:'↗',continue:'↶'})[kind];
    drawing.append(label); return drawing;
  }
  return class {
    constructor(root, options) {
      this.root = root; this.options = options; this.document = C.blank();
      this.fnId = 'main'; this.selected = null; this.running = false; this.history = []; this.traceState = null;
      let restoreError = '';
      if (options.saved) {
        try { this.document = C.validate(JSON.parse(options.saved)); }
        catch { restoreError = 'Il diagramma salvato non è leggibile. Apri un file valido oppure scegli Nuovo diagramma.'; }
      }
      this.build(); this.render(); if (restoreError) this.message(restoreError, true);
    }
    button(text, action, parent, className) {
      const button = el('button', text, className); button.type = 'button';
      button.addEventListener('click', action); parent.append(button); return button;
    }
    select(options, label) {
      const select = el('select'); select.setAttribute('aria-label', label);
      for (const [value, text] of options) { const option = el('option', text); option.value = value; select.append(option); }
      return select;
    }
    build() {
      const toolbar = el('div', undefined, 'flow-toolbar');
      toolbar.setAttribute('role', 'group'); toolbar.setAttribute('aria-label', 'Comandi della subroutine');
      this.fnSelect = this.select([], 'Diagramma della subroutine');
      this.fnSelect.addEventListener('change', () => { this.fnId = this.fnSelect.value; this.selected = null; this.render(); });
      const diagramLabel = el('label', 'Subroutine '); diagramLabel.append(this.fnSelect); toolbar.append(diagramLabel);
      this.addFunction = this.button('Nuova subroutine', () => this.mutate(() => {
        let index = 1; while (this.document.functions.some(fn => fn.name === 'procedura' + index)) index++;
        const fn = { id: C.id(), name: 'procedura' + index, returnType: 'void', params: [], body: [] };
        this.document.functions.push(fn); this.fnId = fn.id; this.selected = null;
      }, true), toolbar, 'flow-new-function');
      this.edit = this.button('Modifica diagramma', () => this.options.onEdit(), toolbar, 'flow-edit-diagram'); this.edit.hidden = true;
      this.propertiesButton = this.button('Parametri e risultato', () => { this.functionProps.open = !this.functionProps.open; }, toolbar, 'flow-properties');
      this.propertiesButton.setAttribute('aria-expanded', 'false');
      this.undoButton = this.button('Annulla', () => this.undo(), toolbar, 'flow-undo');
      this.root.append(toolbar);
      const files = this.options.fileRoot;
      this.fileMenu = el('div', undefined, 'flow-file-menu'); this.fileMenu.id = C.id();
      this.fileMenu.setAttribute('popover', 'auto'); this.fileMenu.setAttribute('role', 'group'); this.fileMenu.setAttribute('aria-label', 'Altre azioni del programma');
      this.file = el('input'); this.file.type = 'file'; this.file.accept = '.json,application/json'; this.file.hidden = true;
      this.file.addEventListener('change', async () => {
        const file = this.file.files[0]; if (!file) return;
        try {
          if (file.size > 250000) throw new Error('File troppo grande: massimo 250 KB.');
          const doc = C.validate(JSON.parse(await file.text()));
          if (!doc.title) doc.title = ProgramFiles.baseName(file.name);
          this.replace(doc);
        } catch (error) { this.message('Apertura non riuscita: ' + error.message, true); }
        this.file.value = '';
      });
      this.openButton = this.button('Apri', () => this.file.click(), files); this.openButton.setAttribute('aria-label', 'Apri diagramma');
      const save = this.button('Salva', () => {
        const name = ProgramFiles.filename(this.document.title || '', '.json');
        ProgramFiles.download(JSON.stringify(this.document, null, 2), name, 'application/json');
        this.message('File preparato: ' + name + '. Lo trovi nei download del browser.');
      }, files, 'flow-save'); save.setAttribute('aria-label', 'Salva diagramma');
      const more = el('button', 'Altro ▾'); more.type = 'button'; more.setAttribute('popovertarget', this.fileMenu.id); more.setAttribute('aria-label', 'Altre azioni del programma');
      more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', this.fileMenu.id);
      files.append(more, this.fileMenu, this.file);
      this.newButton = this.button('Nuovo diagramma', () => this.replace(C.blank()), this.fileMenu); this.newButton.autofocus = true;
      this.exampleButton = this.button('Esempio area', () => this.replace({...C.example(), title: 'Area del rettangolo'}), this.fileMenu);
      this.pngButton = this.button('Esporta PNG', () => this.exportPng(), this.fileMenu);
      this.fileMenu.addEventListener('toggle', event => {
        more.setAttribute('aria-expanded', String(event.newState === 'open'));
        if (event.newState !== 'open') return;
        const anchor = more.getBoundingClientRect(), box = this.fileMenu.getBoundingClientRect();
        this.fileMenu.style.left = Math.max(8, Math.min(anchor.right - box.width, window.innerWidth - box.width - 8)) + 'px';
        this.fileMenu.style.top = Math.max(8, Math.min(anchor.bottom + 6, window.innerHeight - box.height - 8)) + 'px';
      });
      this.fileMenu.addEventListener('click', event => { if (event.target.closest('button')) this.fileMenu.hidePopover(); });
      this.functionProps = el('details', undefined, 'flow-function-props'); this.functionProps.id = C.id();
      const summary = el('summary', 'Parametri e risultato della subroutine'); summary.hidden = true; this.functionProps.append(summary);
      this.functionProps.setAttribute('aria-label', 'Parametri e risultato della subroutine'); this.propertiesButton.setAttribute('aria-controls', this.functionProps.id);
      this.functionProps.setAttribute('aria-hidden', 'true');
      this.functionProps.addEventListener('toggle', () => {
        this.propertiesButton.setAttribute('aria-expanded', String(this.functionProps.open));
        this.functionProps.setAttribute('aria-hidden', String(!this.functionProps.open));
      });
      this.functionForm = el('div'); this.functionProps.append(this.functionForm); this.root.append(this.functionProps);
      this.status = el('p', '', 'flow-status'); this.status.hidden = true; this.status.setAttribute('role', 'status'); this.root.append(this.status);
      this.scopeNote=el('p','Importato da C++: dichiarazioni e durata delle variabili seguono gli ambiti C++, compreso il contatore locale al FOR.','flow-status');this.scopeNote.hidden=true;
      this.canvas = el('div', undefined, 'flow-canvas'); this.canvas.tabIndex = 0;
      this.canvas.addEventListener('scroll',()=>this.hideForTooltip());
      this.canvas.addEventListener('pointerdown', event => this.startBlockDrag(event));
      this.canvas.addEventListener('pointermove', event => this.updateBlockDrag(event));
      this.canvas.addEventListener('pointerup', event => this.dropBlock(event));
      this.canvas.addEventListener('lostpointercapture', event => {
        if (this.blockDrag?.pointerId === event.pointerId) this.endBlockDrag();
      });
      this.canvas.addEventListener('click', event => {
        if (event.detail && this.ignoreDragClick) { event.preventDefault(); event.stopImmediatePropagation(); }
      }, true);
      this.canvas.addEventListener('click', event => {
        if (this.selected && !event.target.closest('.flow-node[role="button"]')) this.selectBlock(null, this.canvas);
      });
      this.canvas.setAttribute('aria-label', 'Diagramma di flusso: seleziona un blocco per modificarlo'); this.root.append(this.canvas);
      this.inspector = el('div', undefined, 'flow-inspector'); this.root.append(this.inspector);
      const palette = el('div', undefined, 'flow-palette');
      this.kindSelect = el('button',undefined,'flow-kind-select'); this.kindSelect.type = 'button';
      this.kindSelect.setAttribute('aria-label','Tipo di blocco da aggiungere');
      this.kindSelect.setAttribute('aria-haspopup','menu'); this.kindSelect.setAttribute('aria-expanded','false');
      this.chooseKind('declare');
      this.kindSelect.addEventListener('click',()=>this.openKindMenu(this.kindSelect,kind=>this.chooseKind(kind)));
      this.insertion = this.select([], 'Posizione del nuovo blocco');
      const typeLabel = el('label', 'Nuovo blocco '); typeLabel.append(this.kindSelect);
      const whereLabel = el('label', 'Posizione '); whereLabel.append(this.insertion);
      palette.append(typeLabel, whereLabel);
      const blockActions=el('div',undefined,'flow-block-actions');palette.append(blockActions);
      this.addButton = this.button('Aggiungi blocco', () => this.addNode(), blockActions, 'flow-add');
      this.pasteButton = this.button('Incolla blocco', () => this.pasteNode(), blockActions);
      this.pasteButton.title = 'Incolla il blocco nella posizione scelta (Ctrl/Cmd+V)';
      this.pasteButton.setAttribute('aria-keyshortcuts', 'Control+V Meta+V');
      this.cancelClipboardButton = this.button('Annulla copia', () => this.cancelClipboard(), palette, 'flow-cancel-clipboard');
      this.root.append(palette);
      this.root.addEventListener('keydown',event=>{
        if(event.target.isContentEditable || event.target.closest('dialog,input,textarea,select,[role="menu"]'))return;
        if (event.key === 'Escape' && this.blockDrag?.preview) {
          event.preventDefault(); this.endBlockDrag(); return;
        }
        if (event.key === 'Escape' && this.clipboard && !this.kindMenu.matches(':popover-open')) {
          event.preventDefault();
          this.cancelClipboard();
          return;
        }
        if(event.key==='Escape'&&this.selected&&!this.kindMenu.matches(':popover-open')) {
          event.preventDefault(); this.selectBlock(null, this.canvas); return;
        }
        if (['Delete', 'Backspace'].includes(event.key) && this.selected && !this.running &&
            !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey &&
            !window.getSelection()?.toString()) {
          event.preventDefault(); this.removeNode(); return;
        }
        if(!(event.ctrlKey||event.metaKey)||event.altKey||event.shiftKey)return;
        const key=event.key.toLowerCase();
        if ((key === 'c' || key === 'x' && !this.running) && this.selected && !window.getSelection()?.toString()) {
          event.preventDefault(); this.setClipboard(key === 'x');
        }
        if(key==='v'&&this.clipboard&&!this.running){event.preventDefault();this.pasteNode();}
      });
      this.kindMenu = el('div',undefined,'flow-kind-menu'); this.kindMenu.id = C.id();
      this.kindMenu.setAttribute('popover','auto'); this.kindMenu.setAttribute('role','menu');
      this.kindMenu.setAttribute('aria-label','Scegli il tipo di blocco'); this.kindSelect.setAttribute('aria-controls',this.kindMenu.id);
      this.kindMenu.addEventListener('toggle',event=>{if(event.newState==='closed')this.menuAnchor?.setAttribute('aria-expanded','false');});
      this.kindMenu.addEventListener('keydown',event=>{
        const items=[...this.kindMenu.querySelectorAll('[role="menuitem"]:not(:disabled)')], index=items.indexOf(document.activeElement);
        let next;
        if(event.key==='ArrowDown')next=(index+1)%items.length;
        else if(event.key==='ArrowUp')next=(index-1+items.length)%items.length;
        else if(event.key==='Home')next=0;else if(event.key==='End')next=items.length-1;
        if(next!==undefined){event.preventDefault();items[next]?.focus();}
      });
      this.root.append(this.kindMenu);
      this.forTooltip = el('div',undefined,'flow-for-tooltip'); this.forTooltip.id = C.id();
      this.forTooltip.setAttribute('popover','manual'); this.forTooltip.setAttribute('role','tooltip'); this.root.append(this.forTooltip);
      const preview = el('section', undefined, 'flow-preview'); preview.setAttribute('aria-label', 'C++ generato'); preview.append(el('h3', 'C++ generato'));
      preview.append(this.scopeNote);
      this.source = el('pre'); this.source.tabIndex = 0; this.source.setAttribute('aria-label', 'Sorgente C++ generato dal diagramma'); preview.append(this.source);
      this.button('Scarica C++ generato', async () => {
        try {
          const {code} = await this.getSource();
          const name = ProgramFiles.filename(this.document.title || '', '.cpp');
          ProgramFiles.download(ProgramFiles.cppWithExercise(code, this.document.exercise), name, 'text/plain');
        } catch {}
      }, preview);
      this.options.sourceRoot.append(preview);
    }
    chooseKind(kind) {
      this.kindSelect.value=kind;
      this.kindSelect.replaceChildren(blockIcon(kind),el('span',menuLabels[kind]),el('span','▾','flow-kind-chevron'));
      this.kindSelect.title = menuLabels[kind];
    }
    hideForTooltip() {
      if(this.forTooltip?.matches(':popover-open'))this.forTooltip.hidePopover();
    }
    showForTooltip(anchor,label) {
      this.forTooltip.textContent=label;
      if(!this.forTooltip.matches(':popover-open'))this.forTooltip.showPopover();
      const box=anchor.getBoundingClientRect(), tip=this.forTooltip.getBoundingClientRect();
      this.forTooltip.style.left=Math.max(8,Math.min(box.left+(box.width-tip.width)/2,window.innerWidth-tip.width-8))+'px';
      this.forTooltip.style.top=(box.top>tip.height+10?box.top-tip.height-8:box.bottom+8)+'px';
    }
    closeKindMenu() {
      if(this.kindMenu?.matches(':popover-open'))this.kindMenu.hidePopover();
      this.menuAnchor?.setAttribute('aria-expanded','false');
    }
    openKindMenu(anchor, select, point = null, caption = 'Nuovo blocco', pastePosition = null) {
      if(this.running)return;
      this.closeKindMenu();
      this.kindMenu.setAttribute('aria-label', 'Scegli il tipo di blocco');
      this.kindMenu.replaceChildren(el('p',caption,'flow-kind-caption'));
      if(pastePosition&&this.clipboard) {
        const {kind} = this.clipboard.node;
        const paste=this.button('',()=>{this.closeKindMenu();this.pasteNode(pastePosition);},this.kindMenu,'flow-kind-option');
        paste.setAttribute('role','menuitem');paste.append(blockIcon(kind),el('span','Incolla blocco · '+menuLabels[kind]));
      }
      for(const [kind,label] of Object.entries(menuLabels)) {
        const button=this.button('',()=>{this.closeKindMenu();select(kind);if(anchor===this.kindSelect)anchor.focus();},this.kindMenu,'flow-kind-option');
        button.setAttribute('role','menuitem');button.append(blockIcon(kind),el('span',label));
      }
      this.showBlockMenu(anchor, point);
    }
    openBlockActions(id, group, point) {
      const anchor = this.selectBlock(id, group);
      this.kindMenu.replaceChildren();
      this.kindMenu.setAttribute('aria-label', 'Azioni del blocco');
      this.addBlockActions(this.kindMenu, C.locate(this.document, id), anchor);
      this.showBlockMenu(anchor, point);
    }
    showBlockMenu(anchor, point) {
      this.menuAnchor = anchor;
      anchor.setAttribute('aria-expanded','true');anchor.setAttribute('aria-controls',this.kindMenu.id);
      this.kindMenu.showPopover();
      const box=anchor.getBoundingClientRect(), menu=this.kindMenu.getBoundingClientRect();
      const left=point?.x??box.left, below=point?.y??box.bottom;
      const top=below+8+menu.height<=window.innerHeight?below+8:Math.max(8,(point?.y??box.top)-menu.height-8);
      this.kindMenu.style.left=Math.max(8,Math.min(left,window.innerWidth-menu.width-8))+'px';
      this.kindMenu.style.top=top+'px';
      this.kindMenu.querySelector('[role="menuitem"]:not(:disabled)')?.focus({preventScroll:true});
    }
    setMetadata(fields) {
      Object.assign(this.document, fields);
      this.options.onChange(JSON.stringify(this.document), true);
    }
    async exportPng() {
      this.pngButton.disabled=true;
      let url;
      try {
        const original=this.canvas.querySelector('svg');
        if(!original)throw new Error('Nessun diagramma da esportare.');
        const fn=this.document.functions.find(fn=>fn.id===this.fnId);
        const suffix = fn.id === 'main' ? '' : ' - ' + ProgramFiles.filename(fn.name, '');
        const name = ProgramFiles.filename(this.document.title || '', suffix + '.png');
        const drawing=original.cloneNode(true), originals=[original,...original.querySelectorAll('*')], copies=[drawing,...drawing.querySelectorAll('*')];
        const properties=['fill','stroke','stroke-width','stroke-dasharray','stroke-linejoin','stroke-linecap','font-family','font-size','font-weight','text-anchor','paint-order','text-decoration'];
        originals.forEach((node,index)=>{const style=getComputedStyle(node);for(const property of properties)copies[index].style.setProperty(property,style.getPropertyValue(property));});
        drawing.querySelectorAll('.flow-edge-hit,.flow-insert-handle,.flow-insert-disc,.flow-insert-plus,title').forEach(node=>node.remove());
        drawing.querySelectorAll('[tabindex]').forEach(node=>node.removeAttribute('tabindex'));
        const {width,height}=original.viewBox.baseVal;
        const scale=Math.min(2,8192/width,8192/height,Math.sqrt(32000000/(width*height)));
        if(!Number.isFinite(scale)||scale<0.2)throw new Error('Diagramma troppo grande per un PNG leggibile: riduci i blocchi.');
        drawing.setAttribute('width',width);drawing.setAttribute('height',height);drawing.setAttribute('xmlns','http://www.w3.org/2000/svg');
        url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(drawing)],{type:'image/svg+xml;charset=utf-8'}));
        const image=new Image();image.src=url;await image.decode();
        const canvas=el('canvas');canvas.width=Math.ceil(width*scale);canvas.height=Math.ceil(height*scale);
        const context=canvas.getContext('2d');if(!context)throw new Error('Esportazione PNG non disponibile nel browser.');
        context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.scale(scale,scale);context.drawImage(image,0,0,width,height);
        const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
        if(!blob)throw new Error('Impossibile creare il PNG.');
        ProgramFiles.download(blob,name,'image/png');this.message('PNG esportato: '+name);
      } catch(error) { this.message('Esportazione non riuscita: '+error.message,true); }
      finally {if(url)URL.revokeObjectURL(url);this.pngButton.disabled=false;}
    }
    message(text, error = false) { this.status.textContent = text; this.status.hidden = !text; this.status.classList.toggle('flow-error', error); }
    mutate(action, openProperties = false) {
      if (this.running) return;
      const current = this.document;
      const previous = JSON.stringify(current);
      try { action(); C.validate(this.document); }
      catch (error) { this.document = JSON.parse(previous); this.render(); this.message(error.message, true); return; }
      const replaced = this.document !== current;
      if (replaced) this.detachClipboardSource();
      this.history.push({previous, replaced});
      if (this.history.length > 30) this.history.shift();
      this.options.onChange(JSON.stringify(this.document)); this.render();
      if (openProperties) this.functionProps.open = true;
    }
    replace(doc) { this.mutate(() => { this.document = doc; this.fnId = 'main'; this.selected = null; }); }
    undo() {
      if (this.running || !this.history.length) return;
      const {title, exercise} = this.document;
      const {previous, replaced} = this.history.pop();
      this.document = JSON.parse(previous); this.selected = null;
      if (replaced) this.detachClipboardSource();
      if (!replaced) Object.assign(this.document, {title, exercise});
      if (!this.document.functions.some(fn => fn.id === this.fnId)) this.fnId = 'main';
      this.options.onChange(JSON.stringify(this.document)); this.render();
    }
    async getSource() {
      try {
        C.generate(this.document);
        this.preview();
        const key = this.sourceKey, revision = this.sourceRevision, generated = await this.sourceReady;
        if (key !== this.sourceKey || revision !== this.sourceRevision) throw new Error('Il diagramma è cambiato: ripeti l’operazione.');
        if (generated instanceof Error) throw generated;
        return generated;
      }
      catch (error) {
        this.message(error.message, true);
        const location = C.locate(this.document, error.node);
        if (location) { this.fnId = location.fn.id; this.selected = location.node.id; this.render(); }
        else if (this.document.functions.some(fn => fn.id === error.node)) { this.fnId = error.node; this.render(); this.functionProps.open = true; }
        throw error;
      }
    }
    setRunning(enabled) { if (this.running !== enabled) { this.running = enabled; this.render(); } }
    clearTrace() { this.traceState = null; this.paintTrace(); }
    field(parent, caption, value, apply, options = null, hint = '', multiline = false) {
      const label = el('label', caption, 'flow-field');
      const input = options ? this.select(options, caption) : el(multiline ? 'textarea' : 'input');
      input.setAttribute('aria-label', caption);
      if (multiline) { input.rows = 4; input.spellcheck = false; }
      else if (!options) input.type = 'text';
      input.value = value ?? ''; input.disabled = this.running;
      if (apply) input.addEventListener('change', () => this.mutate(() => apply(input.value)));
      label.append(input);
      if (hint) {
        const description = el('small', hint); description.id = C.id();
        input.setAttribute('aria-describedby', description.id); label.append(description);
      }
      parent.append(label); return input;
    }
    render() {
      const fn = this.document.functions.find(f => f.id === this.fnId) || this.document.functions[0]; this.fnId = fn.id;
      const found = C.locate(this.document, this.selected);
      if (found?.fn.id !== fn.id) this.selected = null;
      this.fnSelect.replaceChildren(...this.document.functions.map(f => { const option = el('option', f.name + '()'); option.value = f.id; return option; }));
      this.fnSelect.value = fn.id;
      this.scopeNote.hidden=this.document.scope!=='cpp';
      this.root.classList.toggle('flow-running', this.running);
      this.edit.hidden = !this.running;
      this.addFunction.hidden = this.running;
      for (const control of [this.newButton,this.exampleButton,this.openButton,this.addFunction,this.kindSelect,this.insertion,this.addButton]) control.disabled = this.running;
      this.undoButton.disabled = this.running || !this.history.length;
      if (this.clipboard?.cut && !C.locate(this.document, this.clipboard.node.id)) this.clipboard = null;
      this.syncClipboardControls();
      this.renderFunction(fn); this.renderInspector(); this.renderGraph(); this.preview();
    }
    preview() {
      try {
        const candidate = C.generate(this.document), key = JSON.stringify(candidate);
        if (key === this.sourceKey && !this.sourceFailure) {
          this.paintSource();
          this.message(this.running ? 'Esecuzione registrata: usa i passi per seguire i blocchi.' : '');
          return;
        }
        this.sourceKey = key; this.generated = candidate; this.sourceFailure = false;
        const revision = this.sourceRevision = (this.sourceRevision || 0) + 1;
        this.source.textContent = 'Genero il C++…';
        this.sourceReady = this.options.resolveSource(candidate).then(generated => {
          if (this.sourceKey === key && this.sourceRevision === revision) {
            this.generated = generated;
            this.source.replaceChildren(...generated.code.split('\n').map((line, index) => {
              const row = el('span', line || ' ', 'generated-line'); row.dataset.line = index + 1; return row;
            }));
            this.paintSource(!!this.selected);
            this.message(this.running ? 'Esecuzione registrata: usa i passi per seguire i blocchi.' : '');
          }
          return generated;
        }).catch(error => {
          if (this.sourceKey === key && this.sourceRevision === revision) { this.sourceFailure = true; this.source.textContent = error.message; this.message(error.message, true); }
          return error;
        });
      } catch (error) { this.sourceKey = null; this.generated = null; this.sourceReady = Promise.resolve(error); this.source.textContent = error.message; this.message(error.message, true); }
    }
    paintSource(scroll = false) {
      this.source.querySelectorAll('.generated-line').forEach(row => {
        const point = this.generated?.lineMap[Number(row.dataset.line)];
        row.classList.toggle('generated-selected', !!this.selected && point?.fn === this.fnId &&
          (point.node === this.selected || point.node === this.selected + ':entry'));
      });
      if (scroll) {
        const row = this.source.querySelector('.generated-selected');
        if (row) {
          this.source.scrollTop = Math.max(0, row.offsetTop - this.source.offsetTop - this.source.clientHeight / 3);
          this.source.scrollLeft = 0;
        }
      }
    }
    renderFunction(fn) {
      this.functionForm.replaceChildren();
      if (fn.id === 'main') { this.functionForm.append(el('p', 'main è il punto di ingresso: int main(), senza parametri.')); return; }
      const fields = el('div', undefined, 'flow-field-grid');
      this.field(fields, 'Nome subroutine', fn.name, value => { fn.name = value; });
      this.field(fields, 'Tipo restituito', fn.returnType, value => { fn.returnType = value; }, [['void','void · procedura'],...C.types.map(t=>[t,t])]);
      this.functionForm.append(fields, el('h4','Parametri, nell’ordine della chiamata'));
      fn.params.forEach((param, index) => {
        const row = el('div', undefined, 'flow-param');
        this.field(row, `Tipo parametro ${index+1}`, (param.constant?'const ':'')+param.type, value => { param.constant=value.startsWith('const ');param.type=value.replace(/^const /,''); }, C.types.flatMap(t=>[[t,t],['const '+t,'const '+t]]));
        this.field(row, `Nome parametro ${index+1}`, param.name, value => { param.name = value; });
        this.field(row, `Passaggio parametro ${index+1}`, param.mode, value => { param.mode = value; },
          [['value','Per valore'],['reference','Riferimento &'],['pointer','Puntatore *'],['array','Array []']]);
        const remove = this.button('Rimuovi', () => this.mutate(() => fn.params.splice(index,1)), row); remove.disabled = this.running;
        this.functionForm.append(row);
      });
      const controls = el('div', undefined, 'flow-files');
      const add = this.button('Aggiungi parametro', () => this.mutate(() => fn.params.push({name:'',type:'int',mode:'value'})), controls);
      add.disabled = this.running || fn.params.length >= 12;
      const remove = this.button('Elimina subroutine', () => {
        const used = this.document.functions.some(f => {
          const check = list => list.some(n => n.kind==='call'&&n.callee===fn.id || ['then','else','body'].some(key=>Array.isArray(n[key])&&check(n[key])));
          return check(f.body);
        });
        if (used) return this.message('Rimuovi prima i blocchi che chiamano questa subroutine.',true);
        this.mutate(() => { this.document.functions = this.document.functions.filter(f=>f.id!==fn.id); this.fnId='main'; this.selected=null; });
      }, controls); remove.disabled = this.running;
      this.functionForm.append(controls);
    }
    ioHint(kind, mode) {
      if (kind === 'output') return 'Un’espressione per riga. Puoi anche scrivere testo e valore insieme: "Area: ", area.';
      if (this.document.scope === 'cpp') return 'Una variabile o una cella per riga, già dichiarata nel suo ambito C++.';
      if (mode === 'line') return 'Una variabile string per riga. Una nuova variabile senza tipo nasce string.';
      return 'Una per riga, per esempio base, int altezza o v[i]. Se ometti il tipo, il diagramma lo deduce dall’uso.';
    }
    blockFields(node, adding = false) {
      const {kind} = node;
      if (Object.hasOwn(controlFields, kind)) return controlFields[kind];
      if (Object.hasOwn(ioFields, kind)) {
        const content = [...ioFields[kind], this.ioHint(kind, node.mode), true, null, true];
        if (adding) return [content];
        return kind === 'input' ? [content,
          ['mode', 'Tipo lettura', '', false, [['token','Parola o numero · cin'],['line','Riga completa · getline']]],
          ['prompt', 'Domanda nella console (facoltativa)']
        ] : [content, ['ending', 'Fine output', '', false, [['OUTLN','OUTLN · vai a capo alla fine'],['OUT','OUT · continua sulla stessa riga']]]];
      }
      if (kind === 'declare') return [
        ['name', 'Nome variabile'],
        ['type', 'Tipo', '', false, scalarTypes],
        ['mode', 'Forma', '', false, [['value','Variabile / array'],['pointer','Puntatore *'],['reference','Riferimento &']]],
        ['size', 'Dimensione array (facoltativa)', 'Esempio: 5 oppure N costante.'],
        ['init', 'Valore iniziale (facoltativo)', 'Array: valori separati da virgole, senza parentesi graffe.'],
        ['constant', 'Costante', '', false, [['false','No'],['true','Sì · const']]]
      ];
      if (kind === 'assign') return [['expression', 'Assegnamenti', 'Uno per riga: area = base * altezza oppure i = i + 1. Una nuova variabile ricava il tipo dal primo assegnamento.', false, null, true]];
      if (kind === 'call') return [
        ...(node.declareType ? [['declareType', 'Tipo del risultato dichiarato', '', false, scalarTypes]] : []),
        ['callee', 'Subroutine chiamata', '', false, [['','Scegli una subroutine'],...this.document.functions.filter(fn=>fn.id!=='main').map(fn=>[fn.id,fn.name+'()'])]],
        ['args', 'Argomenti', 'Nell’ordine dei parametri; per un indirizzo usa &nome.'],
        ['result', 'Destinazione risultato (facoltativa)', 'Lascia vuoto per una procedura void.']
      ];
      if (kind === 'return') return [['expression', 'Valore restituito', 'Per una procedura void lascia vuoto.']];
      return [];
    }
    blockField(parent, node, definition, apply, adding = false) {
      const [key, caption, hint, , options, multiline] = definition;
      const value = adding && multiline ? '' : key === 'constant' ? String(!!node.constant) : node[key] ?? options?.[0][0];
      const input = this.field(parent, caption, value, apply, options, hint, multiline);
      if (key === 'name') input.placeholder = C.declarationNamePlaceholder;
      return input;
    }
    renderInspector() {
      this.inspector.replaceChildren();
      const found = C.locate(this.document,this.selected), node = found?.node;
      this.inspector.classList.toggle('flow-inspector-empty', !node);
      const positions = [['end','Alla fine del diagramma']];
      if (node) {
        positions.unshift(['after','Dopo il blocco selezionato']);
        if (node.kind === 'if') positions.push(['then','Nel ramo Vero'],['else','Nel ramo Falso']);
        if (Array.isArray(node.body)) positions.push(['body','Nel corpo del ciclo']);
      }
      this.insertion.replaceChildren(...positions.map(([value,text])=>{const option=el('option',text);option.value=value;return option;}));
      if (!node) { this.inspector.append(el('p',this.running?'Seleziona un blocco per consultarne i campi.':'Clicca su una freccia (+) oppure aggiungi un blocco qui sotto.')); return; }
      this.inspector.append(el('h3',C.kinds[node.kind]));
      const fields = el('div',undefined,'flow-field-grid');
      if (node.kind === 'input' && node.grouping === 'chain') this.inspector.append(el('p','Lettura C++ concatenata: la console mostra un’unica risposta per le variabili del blocco.','flow-hint'));
      const definitions = this.blockFields(node);
      if (!definitions.length) this.inspector.append(el('p',node.kind==='break'?'Termina il ciclo che contiene questo blocco.':'Passa al prossimo controllo del ciclo, eseguendo prima l’aggiornamento se è un for.'));
      if (this.running || !Object.hasOwn(controlFields, node.kind)) for (const definition of definitions) {
        const [key] = definition;
        this.blockField(fields, node, definition, value => { node[key] = key === 'constant' ? value === 'true' : value; });
      }
      if (fields.childElementCount) this.inspector.append(fields);
      const actions = el('div',undefined,'flow-files');
      if (!this.running && Object.hasOwn(controlFields, node.kind)) {
        const edit = this.button(node.kind === 'for' ? 'Modifica ciclo FOR' : 'Modifica condizione',
          () => this.configureBlock(node, edit), actions);
        edit.setAttribute('aria-haspopup', 'dialog');
      }
      this.addBlockActions(actions, found);
      this.inspector.append(actions);
    }
    addBlockActions(parent, found, anchor = null) {
      const add = (label, action, disabled = false) => {
        const button = this.button(label, () => {
          if (anchor) { this.closeKindMenu(); anchor.focus({preventScroll:true}); }
          action();
        }, parent, anchor ? 'flow-kind-option' : undefined);
        if (anchor) button.setAttribute('role', 'menuitem');
        button.disabled = disabled;
        return button;
      };
      const {node, list, index, fn, parent: container, branch} = found;
      if (anchor && !this.running) {
        add('Modifica', () => this.configureBlock(node, anchor), ['break','continue'].includes(node.kind))
          .setAttribute('aria-haspopup', 'dialog');
      }
      const copy = add('Copia blocco', () => this.setClipboard(false));
      copy.title = 'Copia anche il contenuto di rami e cicli (Ctrl/Cmd+C)';
      if (anchor && this.running) return;
      const cut = add('Taglia blocco', () => this.setClipboard(true), this.running);
      cut.title = 'Sposta il blocco con i suoi rami e cicli (Ctrl/Cmd+X)';
      cut.setAttribute('aria-keyshortcuts', 'Control+X Meta+X');
      // The drop index is measured before the source block is removed.
      for (const [label, offset, boundary] of [['Sposta su', -1, index === 0], ['Sposta giù', 2, index === list.length - 1]]) {
        add(label, () => this.moveNode(node.id, {fn: fn.id, parent: container?.id || null, branch, index: index + offset}), this.running || boundary);
      }
      const remove = add('Elimina blocco', () => this.removeNode(), this.running);
      remove.title = 'Elimina il blocco selezionato (Canc o Backspace)';
      remove.setAttribute('aria-keyshortcuts', 'Delete Backspace');
    }
    removeNode() {
      const found = C.locate(this.document, this.selected);
      if (this.running || !found) return;
      if (['then', 'else', 'body'].some(key => found.node[key]?.length) &&
          !window.confirm(`Eliminare il blocco ${C.kinds[found.node.kind]} e i blocchi al suo interno?`)) return;
      this.mutate(() => { found.list.splice(found.index, 1); this.selected = null; });
      this.canvas.focus({preventScroll:true});
    }
    addNode() {
      this.insertNode(this.insertionPosition(),this.kindSelect.value);
    }
    setClipboard(cut) {
      const found = C.locate(this.document, this.selected);
      if (!found || cut && this.running) return;
      this.clipboard = {cut, node: cut ? found.node : structuredClone(found.node), sourceId: found.node.id};
      this.syncClipboardControls(); this.renderGraph(); this.canvas.focus({preventScroll:true});
      this.message(cut
        ? 'Taglio in attesa. Incolla dalla posizione scelta o dal menu di una freccia. Esc annulla.'
        : 'Copia pronta. Incolla dalla posizione scelta o dal menu di una freccia. Esc annulla.');
    }
    syncClipboardControls() {
      this.pasteButton.disabled = this.running || !this.clipboard;
      this.cancelClipboardButton.hidden = !this.clipboard;
      this.cancelClipboardButton.textContent = this.clipboard?.cut ? 'Annulla taglio' : 'Annulla copia';
    }
    cancelClipboard() {
      if (!this.clipboard) return;
      const {cut} = this.clipboard;
      this.clipboard = null;
      this.syncClipboardControls(); this.renderGraph(); this.canvas.focus({preventScroll:true});
      this.message(cut ? 'Taglio annullato.' : 'Copia annullata.');
    }
    detachClipboardSource() {
      if (this.clipboard?.cut) this.clipboard = null;
      else if (this.clipboard) this.clipboard.sourceId = null;
    }
    clipboardMarks() {
      const marks = new Set();
      if (!this.clipboard?.sourceId) return marks;
      const source = C.locate(this.document, this.clipboard.sourceId)?.node;
      const collect = node => {
        marks.add(node.id);
        for (const key of ['then','else','body']) if (Array.isArray(node[key])) node[key].forEach(collect);
      };
      if (source) collect(this.clipboard.cut ? source : this.clipboard.node);
      return marks;
    }
    pasteNode(position=this.insertionPosition()) {
      if (!this.clipboard || this.running) return;
      const {node, cut} = this.clipboard;
      if (!cut) { this.insertNode(position, node.kind, node); return; }
      this.moveNode(node.id, position);
    }
    moveNode(id, position) {
      this.mutate(() => {
        this.selected = C.moveAt(this.document, id, position).id;
        if (this.clipboard?.cut && this.clipboard.node.id === id) this.clipboard = null;
      });
      this.focusSelectedBlock();
    }
    startBlockDrag(event) {
      this.ignoreDragClick = false;
      if (this.running || event.pointerType !== 'mouse' || event.button !== 0 || event.ctrlKey) return;
      const group = event.target.closest('.flow-node[role="button"]');
      if (!group) return;
      const source = C.locate(this.document, group.dataset.owner);
      this.blockDrag = {group, source, pointerId: event.pointerId, x: event.clientX, y: event.clientY};
      group.setPointerCapture(event.pointerId);
    }
    updateBlockDrag(event) {
      const drag = this.blockDrag;
      if (drag?.pointerId !== event.pointerId) return;
      if (!drag.preview) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
        this.ignoreDragClick = true;
        this.closeKindMenu(); this.hideForTooltip();
        this.canvas.classList.add('flow-dragging');
        drag.preview = dragPreview(drag.group);
        drag.group.classList.add('flow-drag-source');
      }
      const {clientX, clientY} = event;
      const {width, height} = drag.preview;
      const w = width.baseVal.value, h = height.baseVal.value, gap = 12;
      const x = clientX + gap + w <= window.innerWidth ? clientX + gap : Math.max(0, clientX - w - gap);
      const y = clientY + gap + h <= window.innerHeight ? clientY + gap : Math.max(0, clientY - h - gap);
      drag.preview.style.transform = `translate(${x}px, ${y}px)`;
      const edge = this.dropEdge(event, drag.source);
      if (edge === drag.edge) return;
      drag.edge?.classList.remove('flow-drop-target');
      edge?.classList.add('flow-drop-target');
      drag.edge = edge;
    }
    dropEdge(event, source) {
      const edge = document.elementFromPoint(event.clientX, event.clientY)?.closest('.flow-edge[data-insertable="true"]');
      if (!edge || !this.canvas.contains(edge)) return null;
      const {parent, branch, index} = edge.dataset;
      if (parent === (source.parent?.id || '') && branch === source.branch &&
          [source.index, source.index + 1].includes(Number(index))) return null;
      for (let id = parent; id; id = C.locate(this.document, id)?.parent?.id) {
        if (id === source.node.id) return null;
      }
      return edge;
    }
    dropBlock(event) {
      const drag = this.blockDrag;
      if (drag?.pointerId !== event.pointerId) return;
      const edge = drag.preview && this.dropEdge(event, drag.source);
      this.endBlockDrag();
      if (!edge) return;
      const {parent, branch, index} = edge.dataset;
      this.moveNode(drag.source.node.id, {fn: this.fnId, parent: parent || null, branch, index: Number(index)});
    }
    endBlockDrag() {
      const drag = this.blockDrag;
      if (!drag) return;
      this.blockDrag = null;
      this.canvas.classList.remove('flow-dragging');
      drag.group.classList.remove('flow-drag-source');
      drag.preview?.remove();
      drag.edge?.classList.remove('flow-drop-target');
      if (drag.group.hasPointerCapture(drag.pointerId)) drag.group.releasePointerCapture(drag.pointerId);
    }
    insertionPosition() {
      const fn=this.document.functions.find(f=>f.id===this.fnId), found=C.locate(this.document,this.selected), where=this.insertion.value;
      let position={fn:fn.id,parent:null,branch:'body',index:fn.body.length};
      if(where==='after'&&found)position={fn:fn.id,parent:found.parent?.id||null,branch:found.branch,index:found.index+1};
      else if(['then','else','body'].includes(where)&&found&&Array.isArray(found.node[where]))position={fn:fn.id,parent:found.node.id,branch:where,index:found.node[where].length};
      return position;
    }
    insertNode(position,kind,copied=null,anchor=this.addButton) {
      if (!copied && (Object.hasOwn(ioFields, kind) || Object.hasOwn(controlFields, kind))) {
        this.configureBlock(C.newNode(kind), anchor, position);
        return;
      }
      this.commitNode(position, kind, copied);
    }
    configureBlock(node, anchor, position = null) {
      if (this.running) return;
      this.hideForTooltip();
      const {kind} = node, fields = this.blockFields(node, position !== null);
      if (!fields.length) return;
      const dialog = el('dialog', undefined, 'flow-block-dialog');
      const title = el('h3', (position ? 'Nuovo blocco ' : 'Modifica ') + C.kinds[kind]); title.id = C.id();
      dialog.setAttribute('aria-labelledby', title.id);
      const form = el('form');
      form.append(title);
      const inputs = fields.map(definition => {
        const [key, , , required] = definition;
        const input = this.blockField(form, node, definition, null, position !== null);
        input.maxLength = 1000; input.required = !!required; input.spellcheck = false;
        input.autocomplete = 'off'; input.autocapitalize = 'off';
        input.autofocus = !!required && (position !== null || fields.length === 1);
        input.addEventListener('input', () => input.setCustomValidity(''));
        return [key, input, input.value];
      });
      const actions = el('div', undefined, 'flow-files');
      this.button('Annulla', () => dialog.close(), actions);
      if (!position) this.button('Taglia blocco', () => { dialog.close(); this.setClipboard(true); }, actions);
      const submit = el('button', position ? 'Aggiungi blocco' : 'Salva modifiche', 'flow-add'); submit.type = 'submit'; actions.append(submit);
      const shortcut = el('p', undefined, 'flow-shortcut-hint'); shortcut.id = C.id();
      shortcut.append('Conferma con ', el('kbd', '⌘+Invio'), ' (Mac) o ', el('kbd', 'Alt+Invio'), ' (Windows).');
      submit.setAttribute('aria-keyshortcuts', 'Meta+Enter Alt+Enter');
      submit.setAttribute('aria-describedby', shortcut.id);
      form.append(shortcut, actions); dialog.append(form); this.root.append(dialog);
      form.addEventListener('keydown', event => {
        if (event.key !== 'Enter' || !(event.metaKey || event.altKey) || event.ctrlKey || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        if (!event.repeat) form.requestSubmit(submit);
      });
      form.addEventListener('submit', event => {
        event.preventDefault();
        for (const [, input] of inputs) {
          if (input.required && !input.value.trim()) {
            input.setCustomValidity('Compila questo campo.'); input.reportValidity(); return;
          }
        }
        const content = Object.fromEntries(inputs.filter(([, input, initial]) => position || input.value !== initial)
          .map(([key, input]) => [key, key === 'constant' ? input.value === 'true' : input.value.trim()]));
        dialog.close('save');
        if (position) this.commitNode(position, kind, null, content);
        else if (Object.entries(content).some(([key, value]) => value !== node[key])) this.mutate(() => Object.assign(node, content));
      });
      dialog.addEventListener('close', () => {
        dialog.remove();
        if (!position || dialog.returnValue !== 'save') {
          const target = anchor.isConnected ? anchor : this.canvas.querySelector(`[data-node="${node.id}"]`) || this.addButton;
          target.focus({preventScroll:true});
        }
      });
      dialog.showModal();
    }
    commitNode(position, kind, copied, fields) {
      this.mutate(() => {
        const node = C.insertAt(this.document, position, kind, copied);
        Object.assign(node, fields);
        this.selected = node.id;
      });
      this.focusSelectedBlock();
    }
    focusSelectedBlock() {
      const block = this.canvas.querySelector(`[data-node="${this.selected}"]`);
      (block || this.canvas).focus({preventScroll:true});
      block?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    selectBlock(id, focusNode = this.canvas) {
      this.selected = id;
      this.renderInspector(); this.renderGraph(); this.paintSource(!!id);
      const focus = focusNode === this.canvas ? focusNode : this.canvas.querySelector(`[data-node="${focusNode.dataset.node}"]`);
      focus?.focus({preventScroll:true});
      return focus;
    }
    renderGraph() {
      this.endBlockDrag(); this.closeKindMenu(); this.hideForTooltip();
      const scroll=[this.canvas.scrollLeft,this.canvas.scrollTop]; this.canvas.replaceChildren();
      let graph;
      try { graph=C.layout(this.document,this.fnId); } catch(error) { this.canvas.append(el('p',error.message)); return; }
      this.graph=graph;
      const visible=C.drawingGraph(graph);
      const marks = this.clipboardMarks(), cut = this.clipboard?.cut;
      const nodeOwners = new Map(graph.nodes.map(node => [node.id, node.owner]));
      const scale=document.body.classList.contains('large')?1.2:1;
      const drawing=svg('svg',{viewBox:`0 0 ${graph.width} ${graph.height}`,width:graph.width*scale,height:graph.height*scale,role:'group','aria-label':'Flowchart di '+this.document.functions.find(f=>f.id===this.fnId).name});
      const arrows = svg('g', {class:'flow-arrow-layer','aria-hidden':'true','pointer-events':'none'});
      for(const edge of visible.edges) {
        const group=svg('g',{'class':'flow-edge','data-from':edge.from,'data-to':edge.to});
        const marked = marks.has(nodeOwners.get(edge.from)) && marks.has(nodeOwners.get(edge.to));
        if (marked) group.classList.add(cut ? 'flow-edge-cut' : 'flow-edge-copied');
        group.dataset.routeEdges=edge.indices.join(' ');
        if(edge.owner)group.dataset.owner=edge.owner;if(edge.outcome)group.dataset.outcome=edge.outcome;
        const d=edge.points.map(([x,y],i)=>(i?'L':'M')+x+' '+y).join(' ');
        for(const segment of edge.segments) {
          const part=segment.points.map(([x,y],i)=>(i?'L':'M')+x+' '+y).join(' ');
          const path=svg('path',{d:part,class:'flow-edge-line','data-edges':segment.indices.join(' ')});
          group.append(path);
          const points = segment.head || (segment.endArrow && endArrow(segment.points));
          if (points) {
            const head = svg('polygon', {class:'flow-arrowhead', points:points.map(point=>point.join(',')).join(' ')});
            head.dataset.edges = segment.indices.join(' ');
            if (edge.owner) head.dataset.owner = edge.owner;
            if (edge.outcome) head.dataset.outcome = edge.outcome;
            if (marked) head.classList.add(cut ? 'flow-cut' : 'flow-copied');
            arrows.append(head);
          }
        }
        if(edge.heads.length)group.dataset.arrow=edge.arrow;
        if(edge.insertion&&!this.running) {
          const position=edge.insertion;
          group.dataset.insertable='true';group.dataset.branch=position.branch;group.dataset.parent=position.parent||'';group.dataset.index=position.index;
          const caption=position.parent?(position.branch==='body'?'Nel corpo del ciclo':position.branch==='then'?'Nel ramo Vero':'Nel ramo Falso'):`In ${this.document.functions.find(fn=>fn.id===position.fn).name}()`;
          const description=`Inserisci un blocco · ${caption} · posizione ${position.index+1}`;
          const points = edge.insertionPoints || edge.points;
          const segments=points.slice(1).map((end,i)=>({start:points[i],end,length:Math.hypot(end[0]-points[i][0],end[1]-points[i][1])}));
          const segment=segments.reduce((best,item)=>item.length>best.length?item:best);
          const cx=(segment.start[0]+segment.end[0])/2,cy=(segment.start[1]+segment.end[1])/2;
          const handle=svg('circle',{cx,cy,r:12,class:'flow-insert-handle',role:'button',tabindex:0,'aria-label':description,'aria-haspopup':'menu','aria-expanded':'false'});
          const title=svg('title');title.textContent=description;group.append(title,svg('path',{d,class:'flow-edge-hit'}));
          const disc=svg('circle',{cx,cy,r:7,class:'flow-insert-disc','aria-hidden':'true'});
          const plus=svg('text',{x:cx,y:cy+4,class:'flow-insert-plus','text-anchor':'middle','aria-hidden':'true'});plus.textContent='+';group.append(handle,disc,plus);
          group.addEventListener('click',event=>{event.stopPropagation();this.openKindMenu(handle,kind=>this.insertNode(position,kind,null,handle),{x:event.clientX,y:event.clientY},caption,position);});
          group.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();this.openKindMenu(handle,kind=>this.insertNode(position,kind,null,handle),null,caption,position);}});
        }
        if(edge.text){const [x,y]=edge.points[Math.min(1,edge.points.length-1)];const text=svg('text',{x:x+7,y:y-8});text.textContent=edge.text.length>35?edge.text.slice(0,32)+'…':edge.text;group.append(text);}
        drawing.append(group);
      }
      for(const node of visible.nodes) {
        const group=svg('g',{transform:`translate(${node.x} ${node.y})`,'class':'flow-node '+node.shape,'data-node':node.id,'data-owner':node.owner});
        const block = C.locate(this.document, node.owner)?.node;
        const marked = marks.has(node.owner);
        if (marked) group.classList.add(cut ? 'flow-cut' : 'flow-copied');
        if(node.shape!=='for'&&node.shape!=='join'){const title=svg('title');title.textContent=node.text;group.append(title);}
        group.append(contour(node.shape,node.width,node.height));
        if (node.badge) {
          const badge = svg('text', {x:node.badge.x,y:node.badge.y,'text-anchor':'end',class:'flow-io-tag','aria-hidden':'true'});
          badge.textContent = node.badge.text; group.append(badge);
        }
        if(node.shape==='call'){group.append(svg('path',{d:`M -108 0 L -108 ${node.height} M 108 0 L 108 ${node.height}`,'class':'call-bars'}));}
        const lines=C.visualLines(node.text,node.shape);
        if(node.shape==='for') {
          const text=svg('text',{'text-anchor':'middle',y:node.height/2+4});
          node.parts.forEach((part,index)=>{
            if(index){const separator=svg('tspan');separator.textContent='; ';text.append(separator);}
            const span=svg('tspan',{class:'flow-for-part','data-for-part':part.key,tabindex:0,role:'img','aria-label':part.label+': '+part.text,'aria-describedby':this.forTooltip.id});
            span.textContent=part.text;
            span.addEventListener('pointerenter',()=>this.showForTooltip(span,part.label));
            span.addEventListener('focus',()=>this.showForTooltip(span,part.label));
            span.addEventListener('pointerleave',()=>{if(document.activeElement!==span)this.hideForTooltip();});
            span.addEventListener('blur',()=>this.hideForTooltip());
            text.append(span);
          });group.append(text);
        } else if (node.loopEntry) {
          const text = svg('text', {x:12,y:-7,class:'flow-do-label'});
          text.textContent = node.text; group.append(text);
        } else if(node.shape!=='join') {
          const text=svg('text',{'text-anchor':'middle',y:node.height/2-(lines.length-1)*8+4+(node.badge?6:0)});
          let missingName = block?.kind === 'declare' && !block.name?.trim();
          lines.forEach((line,index)=>{
            const span=svg('tspan',{x:0,dy:index?16:0});
            const name = C.declarationNamePlaceholder, start = missingName ? line.indexOf(name) : -1;
            if (start < 0) span.textContent = line;
            else {
              const placeholder = svg('tspan', {class:'flow-name-placeholder'}); placeholder.textContent = name;
              span.append(line.slice(0, start), placeholder, line.slice(start + name.length));
              missingName = false;
            }
            text.append(span);
          });group.append(text);
        }
        if(node.shape!=='join' && block) {
          const label = marked ? (cut ? ' · da spostare' : ' · copiato') : '';
          group.setAttribute('role','button');group.setAttribute('tabindex','0');group.setAttribute('aria-label',C.kinds[block.kind]+': '+node.text+label);
          group.setAttribute('aria-pressed', String(node.owner === this.selected));
          group.setAttribute('aria-keyshortcuts', 'Shift+F10');
          const editable = !this.running && Object.hasOwn(controlFields, block.kind);
          if (editable) group.setAttribute('aria-haspopup', 'dialog');
          const select=()=>{
            const anchor = this.selectBlock(node.owner, group);
            if (editable) this.configureBlock(block, anchor);
          };
          group.addEventListener('click',select);
          group.addEventListener('contextmenu', event => {
            event.preventDefault();
            const point = {x:event.clientX, y:event.clientY};
            const show = () => { if (group.isConnected) this.openBlockActions(node.owner, group, point); };
            // Some browsers fire contextmenu on press, before popover light dismissal finishes.
            if (event.buttons) window.addEventListener('pointerup', () => requestAnimationFrame(show), {once:true});
            else requestAnimationFrame(show);
          });
          group.addEventListener('keydown', event => {
            if (event.key === 'ContextMenu' || event.key === 'F10' && event.shiftKey) {
              event.preventDefault(); this.openBlockActions(node.owner, group);
            } else if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault(); select();
            }
          });
        }
        if(node.owner===this.selected)group.classList.add('flow-selected');drawing.append(group);
      }
      drawing.append(arrows);
      this.canvas.append(drawing);this.canvas.scrollLeft=scroll[0];this.canvas.scrollTop=scroll[1];this.paintTrace();
    }
    pointAt(trace,index) {
      const step=trace[index], current=step.frames.at(-1);let point=this.generated.lineMap[step.line];
      if(step.event==='fine')point={fn:'main',node:'main:end'};
      else if(step.event==='ritorno implicito'&&point)point={...point,node:point.fn+':end'};
      else if(step.event==='ritorno'&&C.locate(this.document,point?.node)?.node.kind==='return')point={...point,node:point.fn+':end'};
      else if(step.event.startsWith('uscita da ')) {
        if(!current)point={fn:'main',node:'main:end'};
        else for(let i=index-1;i>=0;i--){const candidate=this.generated.lineMap[trace[i].line];if(trace[i].frames.at(-1)?.id===current.id&&candidate?.functionName===current.name){point=candidate;break;}}
      }
      return point?{...point,frame:current?.id||0}:null;
    }
    routeAt(trace,index,point) {
      const current=trace[index];
      for(let i=index-1;i>=0;i--) {
        const previous=this.pointAt(trace,i);if(!previous)continue;
        if(previous.fn!==point.fn||previous.frame!==point.frame)return [];
        if(previous.node===point.node) {
          const condition=trace[i].condition;
          if(current.condition?.action==='test'&&condition?.action==='test'&&current.condition.number!==condition.number)
            return C.pathBetween(this.graph,point.node,point.node,condition.result);
          continue;
        }
        let outcome=null;
        for(let j=i;j>=0;j--){const source=this.pointAt(trace,j);if(source?.node!==previous.node||source.frame!==point.frame)break;
          const condition=trace[j].condition;if(condition?.action==='test'){outcome=condition.result;break;}}
        return C.pathBetween(this.graph,previous.node,point.node,outcome);
      }
      return [];
    }
    showTrace(trace,index,showConditions) {
      if(!this.generated||!trace.length)return this.clearTrace();
      const step=trace[index], current=step.frames.at(-1), point=this.pointAt(trace,index);
      if(!point)return this.clearTrace();
      const previous=trace[index-1];
      const condition=showConditions?(step.condition||(!step.error&&step.event==='prima'&&previous?.condition?.frame===current?.id?previous.condition:null)):null;
      this.traceState={point,condition,route:[]};
      if(this.fnId!==point.fn){this.fnId=point.fn;this.selected=null;this.render();}
      this.traceState.route=this.routeAt(trace,index,point);this.paintTrace();
      const target=this.canvas.querySelector(`[data-node="${point.node}"]`);
      if(target){const box=target.getBBox(), svg_=target.ownerSVGElement;const scale=svg_.getBoundingClientRect().width/svg_.viewBox.baseVal.width;
        const transform=target.transform.baseVal.consolidate().matrix, top=transform.f*scale, left=(transform.e+box.x)*scale;
        if(top<this.canvas.scrollTop||top+box.height*scale>this.canvas.scrollTop+this.canvas.clientHeight)this.canvas.scrollTop=Math.max(0,top-this.canvas.clientHeight/3);
        if(left<this.canvas.scrollLeft||left+box.width*scale>this.canvas.scrollLeft+this.canvas.clientWidth)this.canvas.scrollLeft=Math.max(0,left-(this.canvas.clientWidth-box.width*scale)/2);}
    }
    paintTrace() {
      this.canvas.querySelectorAll('.flow-active,.flow-true,.flow-false,.flow-chosen,.flow-traversed').forEach(node=>node.classList.remove('flow-active','flow-true','flow-false','flow-chosen','flow-traversed'));
      if(!this.traceState)return;
      const {point,condition}=this.traceState;
      if(point.fn===this.fnId)for(const index of this.traceState.route||[]) {
        this.canvas.querySelectorAll(`[data-edges~="${index}"]`).forEach(part=>part.classList.add('flow-traversed'));
        const edge = this.graph.edges[index];
        for (const id of [edge.from, edge.to]) {
          const node = this.canvas.querySelector(`[data-node="${id}"]`);
          if (node?.classList.contains('join')) node.classList.add('flow-traversed');
        }
      }
      this.canvas.querySelector(`[data-node="${point.node}"]`)?.classList.add('flow-active');
      const conditionPoint=condition&&this.generated?.lineMap[condition.line];
      if(conditionPoint?.fn===this.fnId&&condition.action==='test') {
        this.canvas.querySelector(`[data-node="${conditionPoint.node}"]`)?.classList.add(condition.result?'flow-true':'flow-false');
        this.canvas.querySelectorAll('.flow-edge,.flow-arrowhead').forEach(edge=>{if(edge.dataset.owner===conditionPoint.node&&edge.dataset.outcome===String(condition.result))edge.classList.add('flow-chosen',condition.result?'flow-true':'flow-false');});
      }
    }
  };
})();
