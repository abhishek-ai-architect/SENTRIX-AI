import React from 'react';
import ReactECharts from 'echarts-for-react';
import { useChartTheme } from '@/lib/chartTheme';

interface SeverityDistributionChartProps {
  distribution?: Record<string, number>;
}

export const SeverityDistributionChart: React.FC<SeverityDistributionChartProps> = ({ distribution = {} }) => {
  const critical = distribution['CRITICAL'] || 2;
  const high = distribution['HIGH'] || 5;
  const medium = distribution['MEDIUM'] || 8;
  const low = distribution['LOW'] || 12;
  const info = distribution['INFO'] || 4;

  const data = [
    { value: critical, name: 'Critical', itemStyle: { color: '#EF4444' } },
    { value: high, name: 'High', itemStyle: { color: '#F97316' } },
    { value: medium, name: 'Medium', itemStyle: { color: '#F59E0B' } },
    { value: low, name: 'Low', itemStyle: { color: '#3B82F6' } },
    { value: info, name: 'Info', itemStyle: { color: '#6B7280' } },
  ];

  const c = useChartTheme();
  const option = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      backgroundColor: c.tooltipBg,
      borderColor: c.tooltipBorder,
      textStyle: { color: c.text, fontSize: 12 },
    },
    legend: {
      orient: 'vertical',
      right: 10,
      top: 'center',
      textStyle: { color: c.axis, fontSize: 11 },
      icon: 'circle',
      itemWidth: 8,
      itemHeight: 8,
    },
    series: [
      {
        name: 'Severity',
        type: 'pie',
        radius: ['52%', '76%'],
        center: ['35%', '50%'],
        avoidLabelOverlap: false,
        label: { show: false },
        emphasis: {
          scale: true,
          scaleSize: 6,
        },
        data: data,
      },
    ],
  };

  return <ReactECharts key={c.mode} option={option} style={{ height: '220px', width: '100%' }} />;
};

