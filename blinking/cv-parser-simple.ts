#!/usr/bin/env bun

const args = process.argv.slice(2);
if (args.length !== 1) {
  console.error('Usage: bun cv-parser-simple.ts <log-file>');
  process.exit(1);
}

const logFile = args[0];
const filename = logFile.split('/').pop() || '';
const match = filename.match(/docker-compose_(cv-\d+_\d+)_(ppr-cv-p-\d+\.yettel\.rs)\.log/);
const server = match ? match[2] : 'unknown';
const container = match ? match[1] : 'unknown';

const file = Bun.file(logFile);
const content = await file.text();
const lines = content.split('\n');

const correlations = new Map<string, any[]>();

for (const line of lines) {
  if (!line.trim()) continue;
  
  const logMatch = line.match(/\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2},\d{3})\] \[([^\]]+)\] \[([a-z0-9]+)\] (.+)/);
  if (!logMatch) continue;
  
  const [, timestampStr, threadInfo, correlationId, message] = logMatch;
  const threadMatch = threadInfo.match(/thread[^\d]*(\d+)/i);
  const threadId = threadMatch ? threadMatch[1] : '0';
  
  if (!correlations.has(correlationId)) {
    correlations.set(correlationId, []);
  }
  correlations.get(correlationId)!.push({ timestampStr, threadId, threadInfo, message, line });
}

for (const [correlationId, entries] of correlations) {
  if (entries.length < 2) continue;
  
  entries.sort((a, b) => a.timestampStr.localeCompare(b.timestampStr));
  
  // Split entries if there's a gap > 1 hour (3600 seconds)
  const groups: any[][] = [];
  let currentGroup = [entries[0]];
  
  for (let i = 1; i < entries.length; i++) {
    const prevTime = new Date(entries[i-1].timestampStr.replace(',', '.'));
    const currTime = new Date(entries[i].timestampStr.replace(',', '.'));
    const gapSeconds = (currTime.getTime() - prevTime.getTime()) / 1000;
    
    // If gap > 1 hour, start new group (likely correlation ID reuse)
    if (gapSeconds > 3600) {
      groups.push(currentGroup);
      currentGroup = [entries[i]];
    } else {
      currentGroup.push(entries[i]);
    }
  }
  groups.push(currentGroup);
  
  // Process each group as separate interaction
  for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    const group = groups[groupIndex];
    if (group.length < 2) continue;
    
    const start = new Date(group[0].timestampStr.replace(',', '.'));
    const end = new Date(group[group.length - 1].timestampStr.replace(',', '.'));
    const duration = ((end.getTime() - start.getTime()) / 1000).toFixed(2);
    
    const urlMatch = group[0].line.match(/POST \/([^\]]+)/);
    const urlPath = urlMatch ? urlMatch[1] : 'unknown';
    
    const timeMatch = group[0].timestampStr.match(/(\d{4})-(\d{2})-(\d{2}) (\d{2}:\d{2}:\d{2})/);
    const startTime = timeMatch ? `${timeMatch[1]}-${timeMatch[2]}-${timeMatch[3]} ${timeMatch[4]}` : group[0].timestampStr;
    
    let firstMsg = group[0].message.trim();
    if (firstMsg.includes("country code: '")) {
      const countryMatch = firstMsg.match(/country code: '(\w+)'/);
      firstMsg = countryMatch ? `Country: ${countryMatch[1]}` : firstMsg;
    }
    firstMsg = firstMsg.substring(0, 60);
    
    // Use original correlation ID for single group, or add suffix for multiple groups
    const outputCorrelationId = groups.length > 1 ? `${correlationId}_${groupIndex + 1}` : correlationId;
    
    console.log(`${server} ${container} ${outputCorrelationId} ${group[0].threadId} ${duration} ${group.length} ${urlPath} ${startTime} ${firstMsg}`);
  }
}
