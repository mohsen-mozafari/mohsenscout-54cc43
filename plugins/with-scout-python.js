const {
  createRunOncePlugin,
  withAppBuildGradle,
  withProjectBuildGradle,
} = require('@expo/config-plugins');

const CHAQUOPY_VERSION = '17.2.0';
const ROOT_CLASSPATH = 'classpath("com.chaquo.python:gradle:' + CHAQUOPY_VERSION + '")';
const CHAQUOPY_MARKER = 'chaquopy {';

function withScoutPython(config) {
  config = withProjectBuildGradle(config, (mod) => {
    let source = mod.modResults.contents;
    if (!source.includes(ROOT_CLASSPATH)) {
      const match = source.match(/dependencies\s*\{/);
      if (!match || match.index === undefined) {
        throw new Error('Scout Python: root build.gradle has no buildscript dependencies block.');
      }
      const insertAt = match.index + match[0].length;
      source = source.slice(0, insertAt) + '\n        ' + ROOT_CLASSPATH + source.slice(insertAt);
    }
    mod.modResults.contents = source;
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    let source = mod.modResults.contents;
    const androidPlugin = /apply plugin:\s*["']com\.android\.application["']/;
    const pluginMatch = source.match(androidPlugin);
    if (!pluginMatch || pluginMatch.index === undefined) {
      throw new Error('Scout Python: app/build.gradle does not apply com.android.application.');
    }
    if (!source.includes('apply plugin: "com.chaquo.python"') &&
        !source.includes("apply plugin: 'com.chaquo.python'")) {
      const end = pluginMatch.index + pluginMatch[0].length;
      source = source.slice(0, end) + '\napply plugin: "com.chaquo.python"' + source.slice(end);
    }

    if (!source.includes(CHAQUOPY_MARKER)) {
      source += [
        '',
        'chaquopy {',
        '    defaultConfig {',
        '        version = "3.11"',
        '        pip {',
        '            install("-r", "../../tools/youtube-scout/requirements.txt")',
        '        }',
        '    }',
        '    sourceSets {',
        '        getByName("main") {',
        '            srcDir("../../tools/youtube-scout/scripts")',
        '        }',
        '    }',
        '}',
        '',
      ].join('\n');
    }
    mod.modResults.contents = source;
    return mod;
  });

  return config;
}

module.exports = createRunOncePlugin(withScoutPython, 'with-scout-python', '1.0.0');
