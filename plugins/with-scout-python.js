const {
  createRunOncePlugin,
  withProjectBuildGradle,
} = require('@expo/config-plugins');

const CHAQUOPY_VERSION = '17.2.0';
const ROOT_CLASSPATH = 'classpath("com.chaquo.python:gradle:' + CHAQUOPY_VERSION + '")';

function withScoutPython(config) {
  // The Chaquopy plugin is applied only in modules/scout-python (an Android
  // library). Applying it to both the app and library packages the same Java
  // runtime twice and makes checkReleaseDuplicateClasses fail.
  return withProjectBuildGradle(config, (mod) => {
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
}

module.exports = createRunOncePlugin(withScoutPython, 'with-scout-python', '1.0.0');
