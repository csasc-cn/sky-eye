---
name: sky-eye-design-system
description: SkyEye 桌面应用设计规范的实现说明，视觉基线为根目录 DESIGN.md。
---

# SkyEye 设计实现说明

完整视觉规范见根目录 [`DESIGN.md`](../DESIGN.md)。该文档以 [Linear Design Analysis](https://github.com/VoltAgent/awesome-design-md/blob/main/design-md/linear.app/DESIGN.md) 为参考，并按 SkyEye 的桌面科学工具场景做了高密度适配。

实施约束：

- `src/index.css` 是唯一主题 token 来源。
- `src/components/ui/` 提供按钮、表单、面板、工具栏和对话框外壳。
- 业务组件只组合数据和控件，不新增颜色值或脱离规范的字号。
- 默认界面不放功能介绍和实现说明；保留状态、错误、校验和不可逆后果提示。
- FITS 画布保持纯黑，科学叠加层保留绿/黄/红语义色。
