// Entry point for "Voca Test" builds only; never included in a release build.
const { app } = require('electron')
const { join } = require('node:path')

app.setName('Voca Test')
app.setPath('userData', join(app.getPath('appData'), 'Voca Test'))
app.setName = () => {} // The main process names itself "Voca".
require('../../out/main/index.js')
