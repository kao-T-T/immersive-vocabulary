# 第三方数据与许可

扩展代码、人工语境提示、格式示例和测试代码使用 [MIT 许可证](LICENSE)。运行时使用浏览器原生 API 和 SillyTavern 已加载的宿主模块。安装扩展无需安装 npm 包。

| 项目 | 使用范围 | 来源与声明 |
| --- | --- | --- |
| ECDICT | 分发的考试词条、中英文释义、通用音标、考试标签、词频和词形字符串 | 上游提交 `39cfb9672c0906b63569e0453c2e6abfb9ab182a`。保留 [上游 MIT 许可证](licenses/ECDICT.txt) 和作者署名。[原始仓库与字段说明](https://github.com/skywind3000/ECDICT/tree/39cfb9672c0906b63569e0453c2e6abfb9ab182a) |
| Princeton WordNet | ECDICT 说明其部分英文定义和词形处理使用 WordNet | 随包附 [WordNet 3.0 许可原文](licenses/WordNet-3.0.txt)。[Princeton 官方许可](https://wordnet.princeton.edu/license-and-commercial-use) |
| SillyTavern | 扩展宿主和集成测试环境 | 经验证的 release 提交为 `82b64a45c34facbc98ff4b9f33c067d3ccab6a17`。宿主由用户单独安装。[上游项目](https://github.com/SillyTavern/SillyTavern) |
| Python Playwright、Chrome | 可选开发测试工具 | 发布包只含测试脚本。使用已有测试环境执行。[Playwright](https://github.com/microsoft/playwright-python) |

ECDICT 有多个历史数据来源，仓库 LICENSE 和变更记录是本包的数据溯源依据。考试分类沿用该数据集的标签，具体考试大纲由相应机构发布。用户导入的词库及由其辅助服务生成的补充资料保存在用户端。
