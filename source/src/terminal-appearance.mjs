// Preserve a dark reference RGB for xterm's contrast and reverse-video calculations.
const glass={
  background:'#0b1d3000',foreground:'#f4fbff',cursorAccent:'#082738',
  selectionInactiveBackground:'#345269',
  black:'#233b51',red:'#ff998f',green:'#80efc1',yellow:'#ffcf86',
  blue:'#90c7ff',magenta:'#f5aad4',cyan:'#72e6ed',white:'#e3f0fa',
  brightBlack:'#a4bdcf',brightRed:'#ffbcb0',brightGreen:'#acffda',brightYellow:'#ffe1a8',
  brightBlue:'#badcff',brightMagenta:'#ffd1ee',brightCyan:'#abfaff',brightWhite:'#ffffff'
};

export function terminalAppearance({mobile=false,dataset}={}) {
  if(dataset?.appearance==='liquid'){
    const dark=dataset.theme==='dark';
    return {...glass,cursor:dark?'#90eaff':'#90ffe0',selectionBackground:dark?'#365b80':'#306c70'};
  }
  const background='#183447';
  return mobile
    ? {background,foreground:'#eeeae0',cursor:'#ffc648',selectionBackground:'#564a2a'}
    : {background,foreground:'#dce6f0',cursor:'#b9dbef',selectionBackground:'#406584'};
}

export function terminalColors(mobile,dataset){
  return {allowTransparency:!mobile||dataset.appearance==='liquid',theme:terminalAppearance({mobile,dataset})};
}
