#!/usr/bin/env python
"""
Setup script for mstock-client.
"""

from setuptools import setup, find_packages

with open("README.md", "r", encoding="utf-8") as f:
    long_description = f.read()

with open("requirements.txt", "r", encoding="utf-8") as f:
    requirements = [
        line.strip() for line in f
        if line.strip() and not line.startswith("#")
    ]

setup(
    name="mstock-client",
    version="1.0.0",
    author="mStock SDK Contributors",
    author_email="",
    description="Production-ready Python SDK for mStock (Mirae Asset) Type B API",
    long_description=long_description,
    long_description_content_type="text/markdown",
    url="https://github.com/yourusername/mstock-client",
    packages=find_packages(include=["mstock_client", "mstock_client.*"]),
    package_data={"mstock_client": ["py.typed"]},
    classifiers=[
        "Development Status :: 4 - Beta",
        "Intended Audience :: Developers",
        "License :: OSI Approved :: MIT License",
        "Programming Language :: Python :: 3",
        "Programming Language :: Python :: 3.9",
        "Programming Language :: Python :: 3.10",
        "Programming Language :: Python :: 3.11",
        "Programming Language :: Python :: 3.12",
        "Topic :: Office/Business :: Financial :: Investment",
        "Topic :: Software Development :: Libraries :: Python Modules",
    ],
    python_requires=">=3.9",
    install_requires=requirements,
    extras_require={
        "dev": [
            "pytest>=7.0.0",
            "pytest-mock>=3.10.0",
            "pytest-cov>=4.0.0",
            "black>=23.0.0",
            "ruff>=0.1.0",
            "mypy>=1.0.0",
        ],
    },
    entry_points={
        "console_scripts": [
            "mstock-client=mstock_client.cli:main",
        ],
    },
    include_package_data=True,
    zip_safe=False,
)