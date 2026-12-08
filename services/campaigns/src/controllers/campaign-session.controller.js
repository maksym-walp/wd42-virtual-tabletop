const CampaignSessionModel = require('../models/campaign-session.model');
const bus = require('../realtime/bus');
const { loadCampaignOr404, canManage, canView } = require('./load-campaign');

const CampaignSessionController = {
  // Session recaps visible to any campaign member.
  async list(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;

    if (!await canView(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const sessions = await CampaignSessionModel.listByCampaign(campaign.id);
    res.json({ sessions });
  },

  async add(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const { title, content, session_date, visited_locations, related_events, npcs, kind, arc_id } = req.body;
    if (!title || !title.trim()) return res.status(400).json({ message: 'title є обовʼязковим' });
    if (kind !== undefined && kind !== 'session' && kind !== 'arc') {
      return res.status(400).json({ message: 'Невірний тип запису' });
    }
    if (kind !== 'arc' && arc_id && !await CampaignSessionModel.isArc(arc_id, campaign.id)) {
      return res.status(400).json({ message: 'Арку не знайдено' });
    }

    const session = await CampaignSessionModel.add(campaign.id, {
      title: title.trim(), content, session_date, visited_locations, related_events, npcs, kind, arc_id,
    });
    bus.publish(campaign.id, 'sessions');
    res.status(201).json({ session });
  },

  async update(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const { title, content, session_date, visited_locations, related_events, npcs, arc_id } = req.body;
    if (!title || !title.trim()) return res.status(400).json({ message: 'title є обовʼязковим' });
    if (arc_id && (arc_id === req.params.sessionId || !await CampaignSessionModel.isArc(arc_id, campaign.id))) {
      return res.status(400).json({ message: 'Арку не знайдено' });
    }

    const session = await CampaignSessionModel.update(req.params.sessionId, campaign.id, {
      title: title.trim(), content, session_date, visited_locations, related_events, npcs, arc_id,
    });
    if (!session) return res.status(404).json({ message: 'Сесію не знайдено' });
    bus.publish(campaign.id, 'sessions');
    res.json({ session });
  },

  async remove(req, res) {
    const campaign = await loadCampaignOr404(req, res);
    if (!campaign) return;
    if (!canManage(campaign, req.user)) return res.status(403).json({ message: 'Доступ заборонено' });

    const removed = await CampaignSessionModel.remove(req.params.sessionId, campaign.id);
    if (!removed) return res.status(404).json({ message: 'Сесію не знайдено' });
    bus.publish(campaign.id, 'sessions');
    res.status(204).send();
  },
};

module.exports = CampaignSessionController;
