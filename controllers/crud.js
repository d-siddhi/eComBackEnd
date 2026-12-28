const ApiError = require('../utils/ApiError');
const audit = require('../services/audit.service');
const { paginate, slugify } = require('../utils/helpers');

/** Standard list/create/update handlers for simple administrator-managed records. */
module.exports = function crud(Model, { withSlug = false } = {}) {
  const type = Model.modelName;
  const handlers = {
    [`list${type}s`]: async (req, res) => res.json(await paginate(Model, {}, req.q)),
    [`create${type}`]: async (req, res) => {
      if (withSlug) req.body.slug = req.body.slug || slugify(req.body.name);
      if (Model.schema.path('createdBy')) req.body.createdBy = req.user._id;
      const doc = await Model.create(req.body);
      await audit(req, `${type.toLowerCase()}.create`, type, doc._id);
      res.status(201).json({ success: true, data: doc });
    },
    [`update${type}`]: async (req, res) => {
      const doc = await Model.findById(req.params.id);
      if (!doc) throw ApiError.notFound(type);
      // null clears an optional field.
      for (const [k, v] of Object.entries(req.body)) doc.set(k, v === null ? undefined : v);
      // Mongoose only re-checks changed fields; these two depend on another field.
      for (const path of ['endsAt', 'discountValue']) if (Model.schema.path(path)) doc.markModified(path);
      await doc.save();
      await audit(req, `${type.toLowerCase()}.update`, type, doc._id, { changes: req.body });
      res.json({ success: true, data: doc });
    },
  };
  return { list: handlers[`list${type}s`], create: handlers[`create${type}`], update: handlers[`update${type}`] };
};
