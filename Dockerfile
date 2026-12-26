FROM node:24-bookworm-slim AS ui
WORKDIR /source/web
COPY web/package*.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /source
COPY global.json Directory.Build.props .editorconfig ./
COPY src/ src/
RUN dotnet restore src/Sondergraph.Api
COPY --from=ui /source/src/Sondergraph.Api/wwwroot/ src/Sondergraph.Api/wwwroot/
RUN dotnet publish src/Sondergraph.Api -c Release --no-restore -o /out

FROM mcr.microsoft.com/dotnet/aspnet:10.0
WORKDIR /app
COPY --from=build /out/ ./
COPY LICENSE ./
ENV SONDERGRAPH_WORKSPACE=/workspace
RUN mkdir /workspace && chown "$APP_UID" /workspace
USER $APP_UID
VOLUME ["/workspace"]
EXPOSE 8080
ENTRYPOINT ["dotnet", "Sondergraph.Api.dll", "--hosted", "--port", "8080"]
