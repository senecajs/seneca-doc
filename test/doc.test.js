/* Copyright (c) 2019-2026 voxgig and other contributors, MIT License */
'use strict'

const { describe, test, afterEach } = require('node:test')
const assert = require('node:assert/strict')

const Fs = require('fs')
const Os = require('os')
const Path = require('path')

const Seneca = require('seneca')

const Plugin = require('..')
const Render = require('../lib/render')
const Inject = require('../lib/inject')
const Kinds = require('../lib/kinds')

const valid = Seneca.valid

describe('doc', () => {
  const instances = []

  afterEach(async () => {
    while (0 < instances.length) {
      const si = instances.pop()
      await si.close()
    }
  })

  test('happy', async () => {
    await ready(makeSeneca())
  })

  test('describe-plugin', async () => {
    var si = await ready(makeSeneca())
    var out = await si.post('sys:doc,describe:plugin', { plugin: 'doc' })
    assert.equal(out.plugin, 'doc')
    assert.equal(out.def.name, 'doc')
    // Seneca 4 lists patterns in a fixed order, by property name and value.
    assert.deepEqual(
      out.actions.map((a) => a.pattern),
      ['describe:pin,sys:doc', 'describe:plugin,sys:doc'],
    )
    var plugin_action = out.actions[1]
    assert.equal(
      plugin_action.desc,
      'Provide introspection data for a plugin and its actions.',
    )
    assert.equal(Kinds.is_shape_node(plugin_action.rules.plugin), true)
    assert.equal(Kinds.is_shape(out.options_shape), true)
  })

  test('describe-plugin-unknown', async () => {
    var si = await ready(makeSeneca())
    var out = await si.post('sys:doc,describe:plugin', { plugin: 'nope' })
    assert.equal(out.plugin, 'nope')
    assert.equal(out.def, undefined)
    assert.deepEqual(out.actions, [])
    assert.equal(out.options_shape, null)
  })

  test('describe-plugin-dashed-name', async () => {
    var si = makeSeneca().use({
      name: 'my-plug',
      define: function () {
        this.add('p:my-plug,a:1', function a1(msg, reply) {
          reply({ ok: true })
        })
      },
    })
    await ready(si)
    var out = await si.post('sys:doc,describe:plugin', { plugin: 'my-plug' })
    assert.equal(out.plugin, 'my_plug')
    assert.deepEqual(
      out.actions.map((a) => a.pattern),
      ['a:1,p:my-plug'],
    )
  })

  test('describe-plugin-missing', async () => {
    var si = await ready(makeSeneca())
    await assert.rejects(si.post('sys:doc,describe:plugin'), {
      code: 'plugin_missing',
    })
  })

  test('describe-pin', async () => {
    var si = await ready(makeSeneca())
    var out = await si.post('sys:doc,describe:pin', { pin: 'role:seneca' })
    assert.equal(out.pin, 'role:seneca')
    assert.equal(out.actions.length > 0, true)

    out = await si.post('sys:doc,describe:pin', { pin: { sys: 'doc' } })
    assert.deepEqual(out.actions.map((a) => a.pattern).sort(), [
      'describe:pin,sys:doc',
      'describe:plugin,sys:doc',
    ])
  })

  test('describe-pin-missing', async () => {
    var si = await ready(makeSeneca())
    await assert.rejects(si.post('sys:doc,describe:pin'), {
      code: 'pin_missing',
    })
  })

  test('export-generating', async () => {
    var si = await ready(makeSeneca())
    assert.equal(si.export('doc/generating'), false)
    assert.equal(typeof si.export('doc/describe_plugin'), 'function')

    var gi = await ready(makeSeneca(null, { generating: true }))
    assert.equal(gi.export('doc/generating'), true)
  })

  // Load from <name>-doc.js next to the plugin module.
  test('doc-from-file', async () => {
    var si = makeSeneca().use(Path.join(__dirname, 'p0'))
    await ready(si)

    var a1 = si.find('p:p0,a:1')
    assert.equal(a1.desc, 'a1')
    assert.equal(Kinds.is_shape_node(a1.rules.x), true)
    assert.deepEqual(a1.examples, {})
    assert.equal(a1.reply_desc, null)
    assert.equal(a1.path, null)

    var a2 = si.find('p:p0,a:2')
    assert.equal(a2.desc, 'No description provided.')
    assert.deepEqual(a2.rules, {})

    var p0 = si.find_plugin('p0')
    assert.equal(p0.docpath, Path.join(__dirname, 'p0-doc.js'))
    assert.deepEqual(Object.keys(p0.docdef.messages), ['a1'])

    // Rules are documentation; validation needs a validation plugin.
    var out = await si.post('p:p0,a:1', { x: 1 })
    assert.deepEqual(out, { y: 1 })
  })

  // Loaded by relative path from a test folder: the doc file is looked up
  // in the resolved folder, so this plugin's own doc-doc.js is found.
  test('doc-from-file-relative', async () => {
    var si = Seneca().test().use('..')
    instances.push(si)
    await ready(si)

    assert.equal(
      si.find('sys:doc,describe:pin').desc,
      'Provide introspection data for actions matching a _pin_ (a sub pattern).',
    )
    assert.equal(
      si.find_plugin('doc').docpath,
      Path.join(__dirname, '..', 'doc-doc.js'),
    )
  })

  // The validate rules of doc definitions describe messages; Seneca
  // validates only the rules in the action pattern.
  test('validate-rules-are-documentation', async () => {
    var si = makeSeneca()
      .use(Path.join(__dirname, 'p0'))
      .use(Path.join(__dirname, 'p1'))
      .use(Path.join(__dirname, 'p2'))
    await ready(si)

    for (var p of ['p0', 'p1', 'p2']) {
      var a1 = si.find('p:' + p + ',a:1')
      assert.equal(a1.rules.x.t, 'string')
      assert.equal(a1.rules.x.r, true)

      assert.deepEqual(await si.post('p:' + p + ',a:1,x:x'), { y: 'x' })
      assert.deepEqual(await si.post('p:' + p + ',a:1', { x: 1 }), { y: 1 })
      assert.deepEqual(await si.post('p:' + p + ',a:2', { x: 1 }), { y: 1 })
    }
  })

  // Doc definitions in function form receive the Shape builders of Seneca.
  test('docutil', async () => {
    var si = await ready(makeSeneca())
    var docutil = Plugin.intern.make_docutil(si)
    assert.equal(docutil.valid, si.valid)
    assert.throws(() => docutil.Joi, { message: /no longer provides Joi/ })
  })

  // Doc definitions are validated; unknown properties are not allowed.
  test('docdef-invalid', async () => {
    var si = await ready(makeSeneca())
    var shapes = Plugin.intern.make_doc_shapes(si.valid)

    var docdef = { messages: { a1: { desc: 'a1' } } }
    assert.deepEqual(
      Plugin.intern.attempt(shapes.docdef, docdef, 'invalid'),
      docdef,
    )
    assert.throws(
      () => Plugin.intern.attempt(shapes.docdef, { sections: {} }, 'invalid'),
      { message: /^invalid .*messages/ },
    )
    assert.throws(
      () => Plugin.intern.attempt(shapes.actdoc, { desc: 'a', foo: 1 }, 'bad'),
      { message: /^bad .*foo/ },
    )
  })

  // Load from `doc` prop in plugin meta return
  test('doc-from-meta', async () => {
    var si = makeSeneca().use(Path.join(__dirname, 'p1'))
    await ready(si)

    var a1 = si.find('p:p1,a:1')
    assert.equal(a1.desc, 'a1')
    assert.equal(Kinds.is_shape_node(a1.rules.x), true)
    assert.equal(si.find('p:p1,a:2').desc, 'No description provided.')
    assert.equal(si.find_plugin('p1').docpath, undefined)
  })

  // Load from `doc` prop in plugin definition function (function form)
  test('doc-from-define', async () => {
    var si = makeSeneca().use(Path.join(__dirname, 'p2'))
    await ready(si)

    var a1 = si.find('p:p2,a:1')
    assert.equal(a1.desc, 'a1')
    assert.equal(Kinds.is_shape_node(a1.rules.x), true)
    assert.equal(si.find('p:p2,a:2').desc, 'No description provided.')
  })

  // Documentation properties set directly on the action function.
  test('doc-from-function-props', async () => {
    var si = makeSeneca().use(function p3() {
      this.add('p:p3,a:1', a1)
      function a1(msg, reply) {
        reply({ y: msg.x })
      }
      a1.desc = 'direct'
      a1.examples = { 'x:1': 'one' }
      a1.reply_desc = { y: 'x' }
    })
    await ready(si)

    var a1 = si.find('p:p3,a:1')
    assert.equal(a1.desc, 'direct')
    assert.deepEqual(a1.examples, { 'x:1': 'one' })
    assert.deepEqual(a1.reply_desc, { y: 'x' })
  })

  test('options_section', async () => {
    var si = await ready(makeSeneca())
    var out = await si.post('sys:doc,describe:plugin', { plugin: 'doc' })
    var md = Render.options(out)
    assert.equal(md[0].name, 'options')
    assert.ok(md[0].text.includes('## Options'))
    assert.ok(
      md[0].text.includes('* `test` : boolean <i><small>false</small></i>'),
    )
    assert.ok(
      md[0].text.includes(
        '* `generating` : boolean <i><small>false</small></i>',
      ),
    )
    assert.ok(!md[0].text.includes('errors'))
  })

  test('options_section_nested', async () => {
    var shape = valid({
      currency: 'EUR',
      tax: { rate: 0.2 },
      name: valid.Required(String),
      note: valid.Skip(String),
      level: valid.Skip(Number).Describe('Log level.'),
      handler: () => null,
      init$: true,
    })
    var md = Render.options({ def: {}, options_shape: shape })[0].text
    assert.ok(md.includes('* `currency` : string <i><small>"EUR"</small></i>'))
    assert.ok(md.includes('* `tax.rate` : number <i><small>0.2</small></i>'))
    assert.ok(md.includes('* `name` : string <i><small>required</small></i>'))
    assert.ok(md.includes('* `note` : string\n'))
    assert.ok(md.includes('* `level` : number\n : Log level.\n'))
    assert.ok(md.includes('* `handler` : function\n'))
    assert.ok(!md.includes('init$'))

    assert.ok(Render.options({ def: {} })[0].text.includes('*None.*'))
  })

  // An object option without properties is an option; a shape without
  // options says *None.*.
  test('options_section_empty', async () => {
    var md = Render.options({
      def: {},
      options_shape: valid({
        sdk: {},
        wide: valid.Open({}),
        errors: {},
        init$: true,
      }),
    })[0].text
    assert.ok(md.includes('* `sdk` : object\n'))
    assert.ok(md.includes('* `wide` : object\n'))
    assert.ok(!md.includes('*None.*'))

    // Seneca adds `errors: {}` to the defaults of a plugin with errors.
    assert.ok(!md.includes('errors'))

    md = Render.options({ def: {}, options_shape: valid({ init$: true }) })[0]
      .text
    assert.ok(md.includes('## Options\n\n*None.*'))
  })

  // One, Some and All (Shape type list) show the types of the alternatives,
  // and the default an absent value takes.
  test('options_section_alternatives', async () => {
    var shape = valid({
      temperature: valid.One(valid.Default(0.7), null),
      region: valid.One(valid.Default('us-east-1'), null),
      merge: valid.One(true, false, undefined),
      either: valid.One(String, Number),
      file: valid.Skip(valid.One(String, [String])),
      last: valid.Some(valid.Default(1), valid.Default(2)),
      all: valid.All(Number),
      note: valid.One(String, Object).Describe('A note.'),
    })
    var md = Render.options({ def: {}, options_shape: shape })[0].text
    assert.ok(
      md.includes(
        '* `temperature` : number | null <i><small>0.7</small></i>\n',
      ),
    )
    assert.ok(
      md.includes(
        '* `region` : string | null <i><small>"us-east-1"</small></i>\n',
      ),
    )
    assert.ok(
      md.includes('* `merge` : boolean | any <i><small>true</small></i>\n'),
    )
    assert.ok(
      md.includes(
        '* `either` : string | number <i><small>required</small></i>\n',
      ),
    )
    assert.ok(md.includes('* `file` : string | array\n'))
    assert.ok(md.includes('* `last` : number <i><small>2</small></i>\n'))
    assert.ok(md.includes('* `all` : number <i><small>required</small></i>\n'))
    assert.ok(
      md.includes(
        '* `note` : string | object <i><small>required</small></i>\n : A note.\n',
      ),
    )
    assert.ok(!md.includes('list'))

    // The defaults shown are those Seneca applies.
    assert.deepEqual(shape({ either: 'a', note: 'b', all: 1 }), {
      temperature: 0.7,
      region: 'us-east-1',
      merge: true,
      either: 'a',
      file: [],
      last: 2,
      all: 1,
      note: 'b',
    })
  })

  // Options shape: built from the plugin defaults, as Seneca does.
  test('options_shape', async () => {
    var si = await ready(makeSeneca())
    var options_shape = Plugin.intern.options_shape

    assert.equal(options_shape(si, undefined), null)
    assert.equal(options_shape(si, {}), null)
    assert.equal(options_shape(si, { defaults: 'a' }), null)
    assert.equal(options_shape(si, { defaults: joiLike('object') }), null)

    var given = valid({ b: 2 })
    assert.equal(options_shape(si, { defaults: given }), given)

    assert.deepEqual(options_shape(si, { defaults: { a: 1 } })({}), { a: 1 })
    assert.deepEqual(
      options_shape(si, { defaults: ({ valid }) => valid({ c: 3 }) })({}),
      { c: 3 },
    )
    assert.deepEqual(
      options_shape(si, { defaults: ({ valid }) => ({ d: valid.Default(4) }) })(
        {},
      ),
      { d: 4 },
    )
  })

  test('action_list', async () => {
    var si = await ready(makeSeneca())
    var out = await si.post('sys:doc,describe:plugin', { plugin: 'doc' })
    var md = Render.action_list(out)[0].text
    assert.ok(md.includes('## Action Patterns'))
    assert.ok(md.includes('* [describe:pin,sys:doc](#-describepinsysdoc-)'))
    assert.ok(md.includes('describe:plugin,sys:doc'))

    md = Render.action_list(out, { top: ['sys'] })[0].text
    assert.ok(md.includes('* [sys:doc,describe:pin](#-sysdocdescribepin-)'))
  })

  test('action_desc', async () => {
    var si = await ready(makeSeneca())
    var out = await si.post('sys:doc,describe:plugin', { plugin: 'doc' })
    var md = Render.action_desc(out, { top: ['sys'] })[0].text
    assert.ok(md.includes('## Action Descriptions'))
    assert.ok(md.includes('### &laquo; `sys:doc,describe:plugin` &raquo;'))
    assert.ok(
      md.includes('Provide introspection data for a plugin and its actions.'),
    )
    assert.ok(md.includes('* `sys:doc,describe:plugin,plugin:entity`'))
    assert.ok(
      md.includes(
        '* __plugin__ : _string_ : The full name of the plugin (if tagged, use the form name$tag).',
      ),
    )
    assert.ok(
      md.includes(
        '* __pin__ : _any_ : The pin sub pattern in string or object format.',
      ),
    )
    assert.ok(md.includes('#### Replies With'))
    assert.ok(md.includes("plugin: 'plugin parameter'"))
  })

  test('action_desc_shape_rules', async () => {
    var si = makeSeneca().use(function p4() {
      // Scalars in a pattern are matching values; rules need a type or builder.
      this.add(
        'p:p4,a:1',
        {
          x: String,
          y: this.valid.Default(1),
          z: this.valid.Skip(String).Describe('The z.'),
          o: this.valid.Skip({}),
        },
        function a1(msg, reply) {
          reply({ y: msg.x })
        },
      )
    })
    await ready(si)
    var out = await si.post('sys:doc,describe:plugin', { plugin: 'p4' })
    var md = Render.action_desc(out)[0].text
    assert.ok(md.includes('* __x__ : _string_\n'))
    assert.ok(md.includes('* __y__ : _number_ (optional, default: `1`)'))

    // An absent Skip value stays absent, so it has no default.
    assert.ok(md.includes('* __z__ : _string_ (optional) : The z.'))
    assert.ok(md.includes('* __o__ : _object_ (optional)\n'))
  })

  // Joi rules in validate annotations are rendered from their description,
  // when the plugin provides its own Joi.
  test('action_desc_joi_rules', async () => {
    var md = Render.action_desc({
      actions: [
        {
          pattern: 'a:1',
          rules: {
            b: joiLike('string', {
              presence: 'required',
              description: 'The b.',
            }),
            c: joiLike('number', { default: 2 }),
            d: 'other',
          },
        },
      ],
    })[0].text
    assert.ok(
      md.includes('* __b__ : string <i><small>required</small></i>\n : The b.'),
    )
    assert.ok(md.includes('* __c__ : number <i><small>2</small></i>'))
    assert.ok(md.includes("* __d__ : 'other'"))
  })

  test('action_desc_path', async () => {
    var dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'seneca-doc-'))
    var path = Path.join(dir, 'a1.md')
    Fs.writeFileSync(path, 'From a file.')
    var md = Render.action_desc({
      actions: [{ pattern: 'a:1', desc: 'ignored', path: path }],
    })[0].text
    assert.ok(md.includes('### &laquo; `a:1` &raquo;'))
    assert.ok(md.includes('From a file.'))
    assert.ok(!md.includes('ignored'))
  })

  test('sections', async () => {
    var dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'seneca-doc-'))
    var path = Path.join(dir, 'usage.md')
    Fs.writeFileSync(path, 'Usage text.')
    var out = Render.sections({
      def: { docdef: { sections: { usage: { path: path } } } },
    })
    assert.deepEqual(out, [{ name: 'SECTION:usage', text: 'Usage text.' }])

    assert.deepEqual(Render.sections({}), [])
    assert.throws(
      () => Render.sections({ def: { docdef: { sections: { bad: {} } } } }),
      { message: /invalid/ },
    )
  })

  test('update_source', async () => {
    const src = `
a
<!--START:foo-->
b
<!--END:foo-->
c
<!--START:bar-->
d
<!--END:bar-->
e
`
    var out = Inject.update_source(src, {
      foo: [{ name: 'foo', text: 'BBB' }],
      bar: [{ name: 'bar', text: 'DDD' }],
    })

    assert.equal(
      out,
      `
a
<!--START:foo-->
BBB
<!--END:foo-->
c
<!--START:bar-->
DDD
<!--END:bar-->
e
`,
    )

    // Text with $ is inserted literally; unknown markers are left alone.
    out = Inject.update_source(src, {
      foo: [{ name: 'foo', text: 'cost $1' }],
      zed: [{ name: 'zed', text: 'ZZZ' }],
    })
    assert.ok(out.includes('<!--START:foo-->\ncost $1\n<!--END:foo-->'))
    assert.ok(!out.includes('ZZZ'))
  })

  test('update_file', async () => {
    var dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'seneca-doc-'))
    var path = Path.join(dir, 'test.md')
    Fs.copyFileSync(Path.join(__dirname, 'test.md'), path)

    var foo_text = '' + Math.random()
    var bar_text = '' + Math.random()

    Inject.update_file(path, {
      foo: [{ name: 'foo', text: '' + foo_text }],
      bar: [{ name: 'bar', text: '' + bar_text }],
    })

    var out = Fs.readFileSync(path).toString()
    assert.equal(out.indexOf(foo_text) > -1, true)
    assert.equal(out.indexOf(bar_text) > -1, true)
  })

  test('render-intern-nicepat', async () => {
    var rin = Render.intern.nicepat
    var top = ['sys', 'role']
    assert.equal(rin('a:1,sys:foo', top), 'sys:foo,a:1')
    assert.equal(rin('b:2,sys:foo,a:1', top), 'sys:foo,a:1,b:2')
    assert.equal(rin('a:1,role:bar', top), 'role:bar,a:1')
    assert.equal(rin('b:2,role:bar,a:1', top), 'role:bar,a:1,b:2')
    assert.equal(rin('sys:foo,a:1,role:bar', top), 'role:bar,sys:foo,a:1')
    assert.equal(
      rin('b:2,role:bar,a:1,sys:foo', top),
      'role:bar,sys:foo,a:1,b:2',
    )
    assert.equal(rin('b:2,a:1'), 'a:1,b:2')
  })

  // A stand-in for a Joi schema: Joi is not a dependency.
  function joiLike(type, flags) {
    return {
      [Symbol.for('@hapi/joi/schema')]: { version: '17' },
      describe: () => ({ type, flags }),
    }
  }

  function makeSeneca(config, plugin_options) {
    const si = Seneca(config).test().use(Plugin, plugin_options)
    instances.push(si)
    return si
  }

  async function ready(si) {
    await si.ready()
    return si
  }
})
