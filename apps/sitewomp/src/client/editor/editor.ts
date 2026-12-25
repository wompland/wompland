// A page names this file with a version, and to a browser that is another module than the same one without.
// The other scripts can import this one without a version, and then it runs twice. So it only loads the editor,
// which is there once.
void import('./start-editor.ts');
