'use strict';
const ProgramFiles = (() => {
  const cppLimit = 30000, exerciseLimit = 10000;
  const exerciseStart = '// Testo dell’esercizio - Dentro il codice';
  const exerciseEnd = '// Fine del testo dell’esercizio - Dentro il codice';
  const exerciseHeader = new RegExp(`^${exerciseStart}\\r?\\n((?:// \\| [^\\r\\n]* \\|\\r?\\n)+)${exerciseEnd}\\r?\\n`);
  const baseName = name => name.replace(/(?:\.flow\.json|\.cpp|\.cc|\.cxx|\.json)$/i, '').slice(0, 80);
  function filename(name, extension) {
    let base = baseName(name).normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ').replace(/^\.+|[. ]+$/g, '').trim();
    if (!base) base = 'programma';
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(base)) base = '_' + base;
    return base + extension;
  }
  function cppWithExercise(source, exercise) {
    if (!exercise) return source;
    // Chiudi ogni riga con | per evitare che una barra inversa prolunghi il commento.
    const lines = exercise.split(/\r\n?|\n/).map(line => `// | ${line} |`);
    return [exerciseStart, ...lines, exerciseEnd, source].join('\n');
  }
  async function readCpp(file) {
    const tooLarge = () => new Error('Sorgente troppo grande: massimo 30.000 byte di codice, come per l’esecuzione.');
    if (file.size > cppLimit + exerciseLimit * 9 + 128) throw tooLarge();
    let contents;
    try { contents = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer()); }
    catch { throw new Error('Scegli un file di testo C++ con codifica UTF-8.'); }
    const header = exerciseHeader.exec(contents);
    const source = header ? contents.slice(header[0].length) : contents;
    if ((header ? new TextEncoder().encode(source).length : file.size) > cppLimit) throw tooLarge();
    if (source.includes('\0')) throw new Error('Il file contiene dati binari: scegli un sorgente C++.');
    const exercise = header ? header[1].split(/\r?\n/).slice(0, -1).map(line => line.slice(5, -2)).join('\n') : '';
    if (exercise.length > exerciseLimit) throw new Error('Testo dell’esercizio troppo lungo: massimo 10.000 caratteri.');
    return {source, exercise};
  }
  function download(text, filename, type) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(text instanceof Blob ? text : new Blob([text], {type: type + ';charset=utf-8'}));
    link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return {baseName, filename, cppWithExercise, readCpp, download};
})();
if (typeof module !== 'undefined') module.exports = ProgramFiles;
