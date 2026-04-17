# 🤖 扫地机器人智能客服系统

一个基于 LangChain 与 React Agent 架构的智能客服系统，专为扫地机器人产品设计。系统提供自然语言交互、故障诊断、保养建议、选购推荐等功能，并支持通过 Streamlit 快速搭建美观的 Web 前端。

## ✨ 核心特性

- **自然语言对话**：基于通义千问大模型，理解用户关于扫地机器人的各类问题
- **多工具集成**：内置 RAG 知识检索、天气查询、用户信息获取、外部数据抓取等工具
- **流式响应**：前端实时显示 AI 思考过程，提升交互体验
- **模块化设计**：Agent、Tools、Model 分层清晰，便于扩展与维护
- **开箱即用**：提供完整的 Streamlit 前端，一键启动服务

## 🏗️ 技术架构

```
项目架构
├── agent/              # React Agent 核心（调度与决策）
│   ├── react_agent.py     # Agent 主类
│   └── tools/             # 自定义工具集（RAG、天气、用户信息等）
├── config/             # 配置层
│   └── rag.yml            # 模型与向量数据库配置
├── model/              # 模型工厂层（统一接入阿里云 DashScope）
├── rag/                # RAG 检索增强模块
│   ├── rag_service.py     # RAG 服务封装
│   └── vector_store.py    # 向量存储管理
├── chroma_db/          # 向量数据库存储（自动生成）
├── utils/              # 工具函数层（提示词加载、配置处理等）
└── app.py              # Streamlit 前端入口（含内嵌 CSS 样式）
```

## 🚀 快速开始

### 前置要求

- Python 3.8+
- [阿里云 DashScope API Key](https://help.aliyun.com/zh/dashscope/developer-reference/activate-dashscope-and-create-an-api-key)
- 网络环境可访问阿里云 DashScope 服务

### 安装步骤

1. **克隆项目**
   ```bash
   git clone <your-repo-url>
   cd PythonProject
   ```

2. **安装依赖**
   ```bash
   pip install langchain-openai streamlit chromadb python-dotenv
   ```

3. **配置环境变量**
   在项目根目录创建 `.env` 文件，并添加：
   ```env
   DASHSCOPE_API_KEY=your_api_key_here
   ```

### 启动服务

运行 Streamlit 前端：
```bash
streamlit run app.py
```

访问 `http://localhost:8501` 即可使用智能客服系统。

## ⚙️ 配置说明

### 模型配置
编辑 `config/rag.yml` 可切换模型：
```yaml
chat_model_name: qwen-plus          # 对话模型
embedding_model_name: text-embedding-v4  # 嵌入模型
```

目前支持模型：
- `qwen-plus`：通义千问增强版
- `qwen-max`：通义千问最大版
- 其他阿里云 DashScope 支持的模型

### 知识库配置
- 原始文档存放于 `data/` 目录
- 向量数据库自动生成于 `chroma_db/`
- 支持 PDF、TXT、MD 等格式文档

## 📁 项目结构详解

```
PythonProject/
├── agent/                    # Agent 层
│   ├── react_agent.py       # React Agent 实现，负责调度工具与模型
│   └── tools/               # 工具集
│       ├── agent_tools.py   # 核心工具：RAG、天气、用户信息等
│       └── middleware.py    # 中间件：监控、日志、提示词切换
├── config/                  # 配置层
│   └── rag.yml             # 统一的模型配置
├── model/                   # 模型层
│   └── factory.py          # 模型工厂，统一创建与管理模型实例
├── rag/                     # RAG 模块
│   ├── rag_service.py      # RAG 服务封装
│   └── vector_store.py     # 向量存储管理
├── chroma_db/              # 向量数据库（自动生成）
├── data/                   # 知识库文档
├── prompts/                # 提示词模板
├── utils/                  # 工具函数
│   ├── prompt_loader.py    # 提示词加载器
│   ├── config_handler.py   # 配置处理器
│   ├── file_handler.py     # 文件处理器
│   ├── logger_handler.py   # 日志处理器
│   └── path_tool.py        # 路径工具
├── logs/                   # 日志目录
├── app.py                  # Streamlit 前端（主入口）
├── README.md               # 项目说明
└── .env.example            # 环境变量模板（请复制为 .env）
```

## 🔧 可扩展性

本项目采用清晰的模块化设计，极易扩展：

### 1. 添加新工具
在 `agent/tools/agent_tools.py` 中定义新工具函数：
```python
@tool
def your_new_tool(param: str) -> str:
    """工具描述"""
    # 实现逻辑
    return result
```

然后在 `react_agent.py` 中导入并添加到工具列表即可。

### 2. 更换模型
修改 `config/rag.yml` 中的 `chat_model_name` 或 `embedding_model_name`，系统会自动适配。

### 3. 自定义前端
- 修改 `app.py` 中的 Streamlit 界面布局
- 调整内嵌在 `app.py` 中的 CSS 样式（直接修改文件中的样式块）
- 添加新的交互组件

### 4. 扩充知识库
将新文档放入 `data/` 目录，重启服务即可自动索引。

### 5. 集成新数据源
通过 `fetch_external_data` 工具模板，可快速接入第三方 API。

## 🛠️ 开发指南

### 本地开发
1. 安装开发依赖：
   ```bash
   pip install pytest black flake8
   ```

2. 运行测试：
   ```bash
   python -m pytest tests/
   ```

### 代码规范
- 使用 Black 格式化代码
- 遵循 PEP 8 规范
- 添加类型注解

### 提交更改
1. Fork 本仓库
2. 创建功能分支
3. 提交更改
4. 发起 Pull Request

## 📄 许可证

本项目采用 MIT 许可证。您可以根据需要添加 LICENSE 文件。

## 🤝 贡献

欢迎提交 Issue 和 Pull Request！

## 📞 支持

如有问题，请通过以下方式联系：
- 提交 [GitHub Issue](https://github.com/your-username/your-repo/issues)
- 查看 [Wiki 文档](https://github.com/your-username/your-repo/wiki)

---

**✨ 项目特点总结**
- **简单易用**：五分钟完成部署，一键启动服务
- **模块清晰**：各层职责分明，便于理解与修改
- **高度可扩展**：轻松添加工具、更换模型、定制界面
- **生产就绪**：包含错误处理、日志记录、性能监控

开始构建您的智能客服系统吧！