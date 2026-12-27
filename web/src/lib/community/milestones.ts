export type MilestoneLink = { url:string; label:string }
export type Milestone = {
  id:string; firstId:string; secondId:string; title:string
  date:string; place:string; story:string; media:MilestoneLink[]
}

// Recheck saved links on display too. An offline document may be edited outside the app.
export function webLink(value:string) {
  try {
    if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return null
    const url = new URL(value)
    return url.hostname && !url.username && !url.password ? url : null
  } catch { return null }
}

function parseDate(value:string) {
  if (!/^\d{4}(-\d{2}(-\d{2})?)?$/.test(value) || value.startsWith('0000')) return null
  const full = value.length===4 ? value+'-01-01' : value.length===7 ? value+'-01' : value
  const parsed = new Date(full+'T00:00:00Z')
  return !isNaN(parsed.getTime()) && parsed.toISOString().slice(0,10)===full ? parsed : null
}

export function milestoneDate(value:string) {
  return parseDate(value)?.toLocaleDateString(undefined,{
    timeZone:'UTC',year:'numeric',month:value.length>=7 ? 'long' : undefined,day:value.length===10 ? 'numeric' : undefined
  }) ?? ''
}

export function cleanMilestone(item:Milestone) {
  if (!item.firstId || !item.secondId || item.firstId===item.secondId) throw new Error('Choose two different people.')
  const title=item.title.trim(), place=item.place.trim(), story=item.story.trim()
  if (!title || title.length>100) throw new Error('Enter a milestone title up to 100 characters.')
  if (place.length>160 || story.length>3000) throw new Error('Shorten the place or story.')
  if (item.date && !parseDate(item.date)) throw new Error('Check the milestone date.')
  const media=item.media.map(link=>({url:link.url.trim(),label:link.label.trim()}))
  if (media.length>6 || media.some(l=>!webLink(l.url) || l.url.length>2048 || l.label.length>80))
    throw new Error('Use up to six full HTTP or HTTPS links without sign-in details.')
  if (new Set(media.map(l=>l.url)).size !== media.length) throw new Error('This link is already included.')
  return {...item,title,place,story,media}
}
